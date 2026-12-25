// Cathédrale Saint-Pierre et faculté de médecine (ancien monastère Saint-Benoît, XIVe - XIXe siècles).
// Plans et altitudes mesurés sur le LiDAR HD de l'IGN et la maquette de la Métropole, élévations d'après photos.
// Repère : u le long de la nef, du porche vers le chœur ; v vers l'ouest ; h altitude ; en mètres.
// La faculté n'est pas parallèle à la nef : ses points sont relevés en [est, nord] et convertis par `geo`.
import * as THREE from '../vendor/three/three.module.min.js';
import { Facets } from './monuments.js';

const STONE = '#eae0c8';
const TRIM = '#f0e8d4';
const WEATHERED = '#cfc6b0'; // glacis, corniches et tablettes noircis
const CHOIR = '#ebe4d2'; // pierre du XIXe, plus claire
const RUBBLE = '#e2d7ba'; // murs de la faculté
const PALE = '#f0e9d6'; // amphithéâtre d'anatomie
const TILE = '#d4957b';
const OLD_TILE = ['#d6bca2', '#ceb094', '#dac4ab'];
const GLAZED = ['#d8bd84', '#a8895a', '#c6a468', '#85724f', '#e0cb9a'];
const SLATE = '#77808a';
const GLASS = '#4b5661';
const PANE = '#8d9ba3';
const DARK = '#3a3632';
const LOUVRE = '#7d6e5c';
const WHITE = '#e9e6dc';
const DOOR = '#8e2a2c';
const GREEN_DOOR = '#2c4a44';
const BRONZE = '#4f6a5f';
const IRON = '#4a3f3c';

const TURN = 105.5; // orientation de la nef, donc du repère
const FACADE = -46; // mur d'entrée de la nef
const BELFRY = { // étages des clochers, lus sur une vue lointaine calée sur le LiDAR
  front: { base: 60.4, parapet: 77.1, cornice: 75.5, deck: 76, floors: [[60.9, 64.5, 65.9], [67.7, 71.3, 72.8]], half: 0.88, gap: 1.55 },
  transept: { base: 58.5, parapet: 70.8, cornice: 69.4, deck: 69.9, floors: [[58.8, 61.4, 62.4], [63.5, 66.8, 67.9]], half: 0.58, gap: 1.18 },
};

const at = ([u, v], h) => [u, h, -v];
const mix = (a, b, t) => a.map((x, i) => x + (b[i] - x) * t);
const far = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const polar = (angle, radius, [cu, cv] = [0, 0]) => [cu + radius * Math.cos(angle), cv + radius * Math.sin(angle)];
const range = (n) => Array.from({ length: n }, (_, i) => i);
const box = (u0, u1, v0, v1) => [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
/** Hasard reproductible, de 0 à 1. */
const chance = (n) => ((Math.sin(n * 127.1) * 43758.5453) % 1 + 1) % 1;
/** Point relevé en mètres vers l'est et le nord, rendu dans le repère de la nef. */
const geo = ([east, north]) => {
  const [c, s] = [Math.cos(THREE.MathUtils.degToRad(TURN)), Math.sin(THREE.MathUtils.degToRad(TURN))];
  return [east * c + north * s, north * c - east * s];
};

/** Quadrilatère tourné vers la direction donnée, quel que soit l'ordre des points. */
function aim(shape, points, [x, y, z], color, pattern) {
  const [a, b, c, d] = points;
  const [p, q] = [c.map((k, i) => k - a[i]), d.map((k, i) => k - b[i])];
  const facing = (p[1] * q[2] - p[2] * q[1]) * x + (p[2] * q[0] - p[0] * q[2]) * y + (p[0] * q[1] - p[1] * q[0]) * z;
  shape.quad(...(facing < 0 ? [b, a, d, c] : points), color, pattern);
}
const UP = [0, 1, 0];
const DOWN = [0, -1, 0];

/** Polygone convexe quelconque, [u, v, h] par sommet. */
function sheet(shape, ring, color, toward = UP, pattern) {
  const p = ring.map(([u, v, h]) => at([u, v], h));
  for (let i = 1; i + 1 < p.length; i += 2) aim(shape, [p[0], p[i], p[i + 1], p[i + 2] ?? p[i + 1]], toward, color, pattern);
}

/** Volume droit ; le contour tourne dans le sens trigonométrique. `lid` à null : pas de dessus. */
function prism(shape, ring, low, high, color, lid = color) {
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length];
    shape.quad(at(a, low), at(b, low), at(b, high), at(a, high), color);
  });
  if (lid) sheet(shape, ring.map((p) => [...p, high]), lid);
}

/** Contour agrandi de `out`, angles compris. */
function grow(ring, out) {
  const n = ring.length;
  return ring.map((p, i) => {
    const [a, b] = [ring[(i + n - 1) % n], ring[(i + 1) % n]];
    const [d, e] = [[p[0] - a[0], p[1] - a[1]], [b[0] - p[0], b[1] - p[1]]].map(([x, y]) => [y / Math.hypot(x, y), -x / Math.hypot(x, y)]);
    const k = out / (1 + d[0] * e[0] + d[1] * e[1]);
    return [p[0] + (d[0] + e[0]) * k, p[1] + (d[1] + e[1]) * k];
  });
}

/** Moulure qui ceinture un volume. */
function belt(shape, ring, low, high, out, color = WEATHERED) {
  const wide = grow(ring, out);
  ring.forEach((a, i) => {
    const j = (i + 1) % ring.length;
    shape.quad(at(wide[i], low), at(wide[j], low), at(wide[j], high), at(wide[i], high), color);
    shape.quad(at(wide[i], high), at(wide[j], high), at(ring[j], high + out * 0.4), at(a, high + out * 0.4), color);
    shape.quad(at(a, low), at(ring[j], low), at(wide[j], low), at(wide[i], low), color);
  });
}

/** Volume de révolution ; `profile` : [rayon, altitude]. */
function lathe(shape, centre, profile, sides, color, shift = 0) {
  const spot = (i, [r, h]) => at(polar(((i + shift) * 2 * Math.PI) / sides, r, centre), h);
  for (let k = 0; k + 1 < profile.length; k += 1) {
    for (let i = 0; i < sides; i += 1) shape.quad(spot(i, profile[k]), spot(i + 1, profile[k]), spot(i + 1, profile[k + 1]), spot(i, profile[k + 1]), color);
  }
}

/** Repère d'un mur de a vers b : `on(s, out, h)`, s le long du mur, out vers l'extérieur, à droite de a vers b. */
function face(a, b) {
  const length = far(a, b);
  const [du, dv] = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
  return { a, b, length, out: [dv, 0, du], along: [du, 0, -dv], on: (s, d, h) => at([a[0] + du * s + dv * d, a[1] + dv * s - du * d], h) };
}

/** Hauteur d'un arc brisé (ou plein cintre si la flèche égale la demi-ouverture), à x de son axe. */
function arch(x, half, rise) {
  if (!rise) return 0;
  const radius = (half * half + rise * rise) / (2 * half);
  const reach = Math.min(Math.abs(x), half) + radius - half;
  return Math.sqrt(Math.max(0, radius * radius - reach * reach));
}

// Baies : `s` axe, `half` demi-largeur, `sill` appui, `spring` naissance, `rise` flèche ; `disc` pour un œil rond.
const roof = (o, s) => (o.disc ? o.spring + Math.sqrt(Math.max(0, o.half ** 2 - (s - o.s) ** 2)) : o.spring + arch(s - o.s, o.half, o.rise ?? 0));
const floor = (o, s) => (o.disc ? 2 * o.spring - roof(o, s) : o.sill);
const steps = (o) => (o.disc ? o.fine ?? 16 : o.rise ? o.fine ?? 8 : 1);
const stations = (o) => range(steps(o) + 1).map((i) => {
  const t = (2 * i) / steps(o) - 1;
  return o.s + o.half * (steps(o) > 1 ? Math.sin((t * Math.PI) / 2) : t);
});
/** La même baie, rétrécie par l'ébrasement. */
const inner = (o) => {
  const k = o.splay ?? 0;
  return { ...o, half: o.half - k, rise: o.rise ? o.rise - k * 1.1 : 0, sill: o.disc ? 0 : o.sill + k * (o.slope ?? 0.6) };
};

/** Mur percé. `high` peut varier le long du mur (pignon) ; `fill` ferme la baie au fond de l'embrasure. */
function facade(shape, frame, low, high, color, holes = [], cuts = []) {
  const { on, length, out } = frame;
  const top = typeof high === 'function' ? high : () => high;
  const marks = [0, length, ...cuts, ...holes.flatMap(stations)].filter((s) => s > -1e-6 && s < length + 1e-6).sort((x, y) => x - y);
  for (let i = 0; i + 1 < marks.length; i += 1) {
    const [s, t] = [marks[i], marks[i + 1]];
    if (t - s < 1e-4) continue;
    const middle = (s + t) / 2;
    let base = [low, low];
    const crossed = holes.filter((o) => Math.abs(middle - o.s) < o.half).sort((x, y) => floor(x, middle) - floor(y, middle));
    for (const o of [...crossed, null]) {
      const next = o ? [floor(o, s), floor(o, t)] : [top(s), top(t)];
      if (next[0] > base[0] + 1e-3 || next[1] > base[1] + 1e-3) shape.quad(on(s, 0, base[0]), on(t, 0, base[1]), on(t, 0, next[1]), on(s, 0, next[0]), color);
      if (o) base = [roof(o, s), roof(o, t)];
    }
  }
  for (const o of holes.filter((hole) => !hole.bare)) {
    const [deep, small] = [o.deep ?? 0.4, inner(o)];
    const [wide, thin] = [stations(o), stations(small)];
    const jamb = o.jamb ?? color;
    for (let i = 0; i + 1 < wide.length; i += 1) {
      const edge = (height, way) => aim(shape, [on(wide[i], 0, height(o, wide[i])), on(wide[i + 1], 0, height(o, wide[i + 1])), on(thin[i + 1], -deep, height(small, thin[i + 1])), on(thin[i], -deep, height(small, thin[i]))], way, jamb);
      edge(roof, DOWN);
      if (!o.open) edge(floor, UP);
    }
    if (!o.disc) {
      for (const [k, sign] of [[0, 1], [wide.length - 1, -1]]) {
        aim(shape, [on(wide[k], 0, o.sill), on(thin[k], -deep, small.sill), on(thin[k], -deep, small.spring), on(wide[k], 0, o.spring)], frame.along.map((x) => x * sign), jamb);
      }
    }
    o.fill?.(frame, small, -deep, out);
  }
}

/** Remplit le fond d'une baie d'une couleur unie. */
function pane(shape, { on }, o, d, color) {
  const marks = stations(o);
  for (let i = 0; i + 1 < marks.length; i += 1) {
    const [s, t] = [marks[i], marks[i + 1]];
    shape.quad(on(s, d, floor(o, s)), on(t, d, floor(o, t)), on(t, d, roof(o, t)), on(s, d, roof(o, s)), color);
  }
}

/** Trait en relief sur un mur : suite de points [s, h], largeur, saillie. `flat` : la face seule. */
function ribbon(shape, { on, out }, points, wide, d, color, base = 0, flat = false) {
  const n = points.length;
  const closed = far(points[0], points[n - 1]) < 1e-3;
  const sides = points.map((p, i) => {
    const before = points[i ? i - 1 : closed ? n - 2 : 0];
    const after = points[i < n - 1 ? i + 1 : closed ? 1 : n - 1];
    const length = far(before, after);
    const [x, y] = [(-(after[1] - before[1]) / length) * (wide / 2), ((after[0] - before[0]) / length) * (wide / 2)];
    return [[p[0] + x, p[1] + y], [p[0] - x, p[1] - y]];
  });
  for (let i = 0; i + 1 < n; i += 1) {
    const [[a, b], [c, e]] = [sides[i], sides[i + 1]];
    aim(shape, [on(b[0], d, b[1]), on(e[0], d, e[1]), on(c[0], d, c[1]), on(a[0], d, a[1])], out, color);
    if (flat) continue;
    shape.quad(on(a[0], base, a[1]), on(a[0], d, a[1]), on(c[0], d, c[1]), on(c[0], base, c[1]), color);
    shape.quad(on(e[0], base, e[1]), on(e[0], d, e[1]), on(b[0], d, b[1]), on(b[0], base, b[1]), color);
  }
}

const bow = (s, half, spring, rise, n = 8) => range(n + 1).map((i) => {
  const x = half * Math.sin(((2 * i) / n - 1) * (Math.PI / 2));
  return [s + x, spring + arch(x, half, rise)];
});
const ring = (s, h, radius, n = 12) => range(n + 1).map((i) => [s + radius * Math.sin((i * 2 * Math.PI) / n), h + radius * Math.cos((i * 2 * Math.PI) / n)]);

/** Bloc posé contre un mur : s, saillie, hauteur ; `ends` : dessus et dessous à dessiner. */
function block(shape, frame, [s0, s1], [d0, d1], [low, high], color, ends = [true, true]) {
  const [p, q, r, t] = [[s0, d0], [s0, d1], [s1, d1], [s1, d0]].map(([s, d]) => (h) => frame.on(s, d, h));
  const back = frame.along.map((x) => -x);
  aim(shape, [q(low), r(low), r(high), q(high)], frame.out, color);
  aim(shape, [p(low), q(low), q(high), p(high)], back, color);
  aim(shape, [r(low), t(low), t(high), r(high)], frame.along, color);
  if (ends[0]) aim(shape, [p(high), q(high), r(high), t(high)], UP, color);
  if (ends[1]) aim(shape, [p(low), q(low), r(low), t(low)], DOWN, color);
}

/** Tablette sans retours, pour les appuis et corniches de fenêtre. */
function ledge(shape, { on, out }, [s0, s1], d, [low, high], color) {
  aim(shape, [on(s0, d, low), on(s1, d, low), on(s1, d, high), on(s0, d, high)], out, color);
  aim(shape, [on(s0, 0, high), on(s1, 0, high), on(s1, d, high), on(s0, d, high)], UP, color);
  aim(shape, [on(s0, 0, low), on(s1, 0, low), on(s1, d, low), on(s0, d, low)], DOWN, color);
}

/** Contrefort dont le dessus descend en glacis de `high` (au mur) à `lip` (au nez). */
function buttress(shape, frame, s, half, reach, low, lip, high, color, cap = WEATHERED) {
  const { on, out, along } = frame;
  aim(shape, [on(s - half, reach, low), on(s + half, reach, low), on(s + half, reach, lip), on(s - half, reach, lip)], out, color);
  for (const k of [-1, 1]) aim(shape, [on(s + k * half, 0, low), on(s + k * half, reach, low), on(s + k * half, reach, lip), on(s + k * half, 0, high)], along.map((x) => x * k), color);
  aim(shape, [on(s - half, reach + 0.1, lip), on(s + half, reach + 0.1, lip), on(s + half, 0, high), on(s - half, 0, high)], UP, cap);
}

/** Pile coiffée d'un petit toit à deux pentes, faîte perpendiculaire au mur. */
function gabled(shape, frame, s, half, [d0, d1], low, eaves, color, pitch = 1.3) {
  const { on, out, along } = frame;
  const tip = eaves + half * pitch;
  block(shape, frame, [s - half, s + half], [d0, d1], [low, eaves], color, [false, false]);
  for (const [d, k] of [[d1, 1], [d0, -1]]) aim(shape, [on(s - half, d, eaves), on(s + half, d, eaves), on(s, d, tip), on(s, d, tip)], out.map((x) => x * k), color);
  for (const k of [-1, 1]) {
    aim(shape, [on(s + k * (half + 0.1), d0 - 0.08, eaves - 0.1), on(s + k * (half + 0.1), d1 + 0.12, eaves - 0.1), on(s, d1 + 0.12, tip + 0.08), on(s, d0 - 0.08, tip + 0.08)], along.map((x, i) => x * k + UP[i]), WEATHERED);
  }
}

/** Pinacle : dé, flèche carrée et crochets sur les arêtes. */
function pinnacle(shape, centre, [foot, waist, top], half, rows) {
  const square = (r) => box(centre[0] - r, centre[0] + r, centre[1] - r, centre[1] + r);
  prism(shape, square(half), foot, waist, STONE, null);
  belt(shape, square(half), waist - 0.12, waist, 0.08);
  const [low, high] = [square(half * 0.92), square(half * 0.26)];
  low.forEach((a, i) => {
    const j = (i + 1) % 4;
    shape.quad(at(a, waist), at(low[j], waist), at(high[j], top), at(high[i], top), WEATHERED);
  });
  sheet(shape, high.map((p) => [...p, top]), WEATHERED);
  for (let row = 0; row < rows; row += 1) {
    const t = (row + 0.45) / rows;
    const h = waist + (top - waist) * t;
    low.forEach((a, i) => { // crochet : une feuille qui sort de l'arête
      const [p, away] = [mix(a, high[i], t), [Math.sign(a[0] - centre[0]), Math.sign(a[1] - centre[1])]];
      const tip = [p[0] + away[0] * 0.17, p[1] + away[1] * 0.17];
      const [l, r] = [[p[0] - away[1] * 0.1, p[1] + away[0] * 0.1], [p[0] + away[1] * 0.1, p[1] - away[0] * 0.1]];
      aim(shape, [at(l, h), at(r, h), at(tip, h + 0.16), at(tip, h + 0.16)], [away[0], -1, -away[1]], WEATHERED);
      aim(shape, [at(l, h + 0.2), at(r, h + 0.2), at(tip, h + 0.16), at(tip, h + 0.16)], UP, WEATHERED);
    });
  }
}

/** Rang de petits corbeaux sous une corniche. */
function modillions(shape, frame, pitch, wide, reach, low, high) {
  const count = Math.round(frame.length / pitch);
  for (let i = 0; i < count; i += 1) {
    const s = ((i + 0.5) * frame.length) / count;
    const [l, r] = [s - wide / 2, s + wide / 2];
    const { on, out, along } = frame;
    aim(shape, [on(l, 0.02, low), on(r, 0.02, low), on(r, reach, high), on(l, reach, high)], out.map((x, k) => x - UP[k]), WEATHERED);
    for (const [e, k] of [[l, -1], [r, 1]]) aim(shape, [on(e, 0, low), on(e, reach, high), on(e, 0, high), on(e, 0, high)], along.map((x) => x * k), WEATHERED);
  }
}

const gargoyles = (shape, corners, h, reach = 0.9) => corners.forEach(([p, [x, y]]) => shape.beam(at(p, h), at([p[0] + x * reach, p[1] + y * reach], h + 0.08), 0.2, 0.26, WEATHERED));

/**
 * Clocher carré à deux étages de baies. `plan` [u0, u1, v0, v1] ; `twin` : nombre de baies par côté
 * (sud-est du repère, est, nord, porche) ; `shift` écarte la baie de la tourelle d'escalier.
 */
function belfry({ rock, plain }, plan, kind, { foot, twin, shift = [0, 0, 0, 0], louvres, openwork, posts }) {
  const { base, parapet, cornice, deck, floors, half, gap } = BELFRY[kind];
  const footprint = box(...plan);
  const corners = footprint.map((p, i) => [p, [[-1, -1], [1, -1], [1, 1], [-1, 1]][i].map((x) => x * 0.72)]);
  const big = kind === 'front';
  footprint.forEach((a, i) => {
    const frame = face(a, footprint[(i + 1) % 4]);
    const axis = frame.length / 2 + shift[i];
    const places = twin[i] === 2 ? [axis - gap, axis + gap] : [axis];
    const holes = floors.flatMap(([sill, spring, top]) => places.map((s) => ({
      s, half: half + 0.22, sill, spring, rise: top - spring + 0.24, splay: 0.22, slope: 0, deep: louvres ? 0.75 : 1.1, jamb: TRIM,
      fill: louvres && ((f, o, d) => {
        pane(plain, f, o, d - 0.25, DARK);
        for (let h = o.sill + 0.5; h < o.spring + 0.7; h += 0.72) {
          aim(plain, [f.on(o.s - o.half, d - 0.2, h + 0.4), f.on(o.s + o.half, d - 0.2, h + 0.4), f.on(o.s + o.half, d + 0.4, h), f.on(o.s - o.half, d + 0.4, h)], UP, LOUVRE);
          ribbon(plain, f, [[o.s - o.half, h - 0.04], [o.s + o.half, h - 0.04]], 0.16, d + 0.4, LOUVRE, d, true);
        }
      }),
    })));
    facade(rock, frame, foot, parapet > cornice ? cornice : parapet, STONE, [...holes, ...(openings(kind, i, plan) ?? [])]);
    for (const [, spring, top] of floors) { // le bandeau se relève en archivolte au-dessus des baies
      const hood = half + 0.5;
      const line = [[0, spring]];
      for (const s of places) line.push([s - hood, spring], ...bow(s, hood, spring, top - spring + 0.55, 8), [s + hood, spring]);
      line.push([frame.length, spring]);
      ribbon(rock, frame, line.filter((p, k) => !k || far(p, line[k - 1]) > 0.02), 0.24, 0.2, WEATHERED);
    }
    modillions(rock, frame, big ? 0.62 : 0.9, 0.24, 0.32, cornice - 0.4, cornice - 0.02);
    if (big) modillions(rock, frame, 0.78, 0.36, 0.5, base - 0.95, base - 0.2);
    const rail = face(grow(footprint, 0.05)[i], grow(footprint, 0.05)[(i + 1) % 4]);
    const eyes = openwork ? [0.29, 0.71].flatMap((k) => [-1.5, -0.5, 0.5, 1.5].map((e) => ({ s: rail.length * k + e * 0.86, disc: true, fine: 8, half: 0.35, spring: cornice + 0.88, deep: 0.22 }))) : [];
    facade(rock, rail, cornice, parapet, STONE, eyes);
    const back = face(grow(footprint, -0.3)[(i + 1) % 4], grow(footprint, -0.3)[i]);
    facade(rock, back, deck - 0.6, parapet, STONE, eyes.map((o) => ({ ...o, s: back.length - (o.s - 0.35), bare: true })));
    rock.quad(...[[0, 0.05], [frame.length, 0.05], [frame.length, -0.3], [0, -0.3]].map(([s, d]) => frame.on(s, d, parapet)), WEATHERED);
  });
  belt(rock, footprint, base - 0.2, base, big ? 0.5 : 0.22);
  belt(rock, footprint, floors[1][0] - 0.42, floors[1][0] - 0.18, 0.2);
  belt(rock, footprint, cornice - 0.02, cornice + 0.2, big ? 0.42 : 0.35);
  for (const h of [base - 0.1, floors[1][0] - 0.3, cornice + 0.1]) gargoyles(rock, corners, h, 0.95);
  sheet(rock, footprint.map((p) => [...p, deck]), WEATHERED);
  sheet(rock, footprint.map((p) => [...p, base]), WEATHERED);
  const size = big ? [parapet + 1.35, big && 83.2] : [parapet + 0.75, 74.5];
  for (const p of posts) pinnacle(rock, p, [deck - 0.2, ...size], big ? 0.52 : 0.4, big ? 7 : 5);
}

let glazier = null; // les matières du bâtiment en cours, pour les vitrages rangés dans les listes de baies
/** Petites ouvertures percées sous l'étage des cloches. */
function openings(kind, side, plan) {
  const slit = (s, sill, spring, half = 0.28) => ({ s, half, sill, spring, rise: half * 1.2, fine: 4, splay: 0.08, deep: 0.5, jamb: TRIM, fill: glass(false) });
  const middle = side % 2 ? (plan[3] - plan[2]) / 2 : (plan[1] - plan[0]) / 2;
  if (kind === 'front') {
    if (side === 3) return [{ s: middle, half: 1.45, sill: 36.4, spring: 40.6, rise: 2.5, splay: 0.6, slope: 1.3, deep: 0.95, jamb: TRIM, fill: glass(true) }, slit(middle + (plan[2] < 0 ? -0.2 : -2.2), 47.6, 48.9), slit(middle + (plan[2] < 0 ? 0.6 : -2.2), 53, 54.4)];
    return [slit(middle, 55.1, 56.7), slit(middle, 47.6, 48.9)];
  }
  return side === 2 ? [slit(middle, 48, 50), slit(middle + 0.6, 38.6, 40.4, 0.62)] : [slit(middle, 42, 43.6), slit(middle, 48, 50)];
}

/** Vitrage d'une baie gothique : verre sombre et, si `tracery`, deux lancettes et un oculus. */
const glass = (tracery) => (frame, o, d) => {
  const { rock, plain } = glazier;
  pane(plain, frame, o, d, GLASS);
  if (!tracery) return;
  const { s, half, sill, spring, rise } = o;
  const eye = half * 0.42;
  const [draw, wide] = [(points) => ribbon(rock, frame, points, wide, d + 0.16, TRIM, d, true), half * 0.14];
  draw([[s, sill], [s, spring - half * 0.1]]);
  for (const k of [-0.5, 0.5]) draw(bow(s + k * half, half / 2, spring - half * 0.45, half * 0.62, 6));
  draw(ring(s, spring + Math.max(rise * 0.36, eye), eye, 10));
  for (const k of [-0.5, 0.5]) for (let h = sill + 1.1; h < spring - half * 0.5; h += 2.1) ribbon(plain, frame, [[s + (k - 0.42) * half, h], [s + (k + 0.42) * half, h]], 0.05, d + 0.05, DARK, d, true);
};

/** Tourelle d'escalier, serrée contre un clocher. */
function turret(rock, centre, radius, sides, foot, eaves, tip, bands = [], cap = 0.18) {
  const shift = sides === 8 ? 0.5 : 0;
  lathe(rock, centre, [[radius, foot], [radius, eaves]], sides, STONE, shift);
  for (const h of bands) lathe(rock, centre, [[radius, h - 0.1], [radius + 0.16, h - 0.02], [radius + 0.16, h + 0.14], [radius, h + 0.22]], sides, WEATHERED, shift);
  lathe(rock, centre, [[radius, eaves - 0.25], [radius + cap, eaves], [0.1, tip - 0.15], [0.16, tip], [0, tip + 0.2]], sides, WEATHERED, shift);
}

/** Les quatre clochers. */
function towers(parts) {
  const { rock, plain } = parts;
  const grid = (us, vs, skip) => us.flatMap((u, i) => vs.map((v, j) => [u, v, `${i}${j}`])).filter(([, , id]) => id !== '11' && !skip.includes(id)).map(([u, v]) => [u, v]);
  // Façade, à l'est puis à l'ouest.
  belfry(parts, [-46.6, -36.2, -18, -8], 'front', { foot: 29, twin: [2, 1, 2, 2], shift: [0, 1.2, 0, 0], louvres: true, openwork: true, posts: grid([-46, -41.3, -36.8], [-17.4, -13, -8.6], ['20', '21']) });
  belfry(parts, [-46.6, -36.2, 8.2, 18.5], 'front', { foot: 29, twin: [2, 1, 2, 2], shift: [0, -1.2, 0, 0], louvres: true, posts: grid([-46, -41, -36.8], [8.8, 13.3, 17.9], ['21', '01']) });
  const east = [-35.8, -14.9];
  const bands = [60.3, 64.5, 67.3, 71.3, 75.5];
  turret(rock, east, 1.75, 8, 29, 80.1, 82.8, [...bands, 77.6], 0.45);
  range(8).forEach((i) => { // arcatures et gargouilles du couronnement
    const [a, b] = [i, i + 1].map((k) => polar(((k + 0.5) * Math.PI) / 4, 1.78, east));
    const frame = face(a, b);
    ribbon(rock, frame, bow(frame.length / 2, 0.48, 78.9, 0.7, 6), 0.14, 0.12, TRIM);
    const away = polar(((i + 0.5) * Math.PI) / 4, 1);
    gargoyles(rock, [[polar(((i + 0.5) * Math.PI) / 4, 1.9, east), away]], 80.1, 0.75);
  });
  turret(rock, [-35.9, 15], 1.5, 8, 29, 78.3, 82.6, bands);
  // Massif adossé à la tour ouest, reste du monastère.
  prism(rock, box(-46.6, -38.6, 18.5, 20.6), 30, 58.6, RUBBLE, null);
  sheet(rock, [[-46.6, 18.5, 60], [-38.6, 18.5, 60], [-38.6, 20.6, 58.6], [-46.6, 20.6, 58.6]], WEATHERED);
  // Cage de fer et cloches de l'horloge.
  const cage = [-45.6, 13.3];
  prism(rock, box(-46.4, -44.6, 12.2, 14.4), 76, 77.5, STONE);
  for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    const post = (r, h) => at([cage[0] + i * r, cage[1] + j * r], h);
    plain.beam(post(0.75, 77.5), post(0.6, 80.6), 0.1, 0.1, IRON);
    plain.beam(post(0.6, 80.6), post(0.05, 82.3), 0.09, 0.09, IRON);
  }
  for (const h of [78.4, 80.6]) for (const [i, j, k, l] of [[-1, -1, 1, -1], [1, -1, 1, 1], [1, 1, -1, 1], [-1, 1, -1, -1]]) plain.beam(at([cage[0] + i * 0.68, cage[1] + j * 0.68], h), at([cage[0] + k * 0.68, cage[1] + l * 0.68], h), 0.07, 0.07, IRON);
  lathe(plain, cage, [[0.5, 79], [0.42, 79.2], [0.28, 79.8], [0, 80]], 10, BRONZE);
  lathe(plain, cage, [[0, 82.5], [0.24, 82.75], [0, 83]], 8, IRON);
  plain.beam(at(cage, 82.9), at(cage, 85.4), 0.07, 0.07, IRON);
  plain.beam(at([cage[0], cage[1] - 0.45], 84.6), at([cage[0], cage[1] + 0.45], 84.6), 0.06, 0.1, IRON);

  // Transept.
  belfry(parts, [-7.1, 2, -14, -7.8], 'transept', { foot: 28, twin: [2, 1, 2, 1], posts: grid([-6.6, -2.4, 1.6], [-13.4, -10.9, -8.4], ['01', '21', '22']) });
  belfry(parts, [-7.1, 2, 8.2, 14.3], 'transept', { foot: 28, twin: [2, 1, 2, 1], posts: grid([-6.6, -2.2, 1.6], [8.8, 11.2, 13.8], ['01', '21', '20']) });
  for (const v of [-7.7, 7.8]) turret(rock, [1.3, v], 1.02, 12, 56, 72, 74.5, [69.5]);
}

/** Le porche : deux piliers ronds, trois arcs ouverts et une voûte sur croisée d'ogives. */
function porch({ rock, plain }) {
  const pillars = [[-57.2, -6.35], [-57.2, 6.5]];
  for (const p of pillars) {
    lathe(rock, p, [[2.5, 30], [2.5, 32.4], [2.36, 32.7], [2.36, 39.1], [2.52, 39.25], [2.5, 39.5], [2.24, 39.8], [2.22, 53.1], [2.46, 53.35], [2.46, 53.65], [2.2, 53.75], [0.16, 63.1]], 40, STONE);
    lathe(rock, p, [[0.1, 63], [0.24, 63.25], [0.2, 63.5], [0, 63.6]], 10, TRIM);
  }
  const key = [-50.8, 0.1];
  const [LIP, CREST] = [53.6, 55.9]; // rampants des trois pignons
  const spring = 47.6;
  const gable = (length, axis) => (s) => CREST - ((CREST - LIP) * Math.abs(s - axis)) / (s < axis ? axis : length - axis);
  const sides = [
    { a: [-58, 6.5], b: [-58, -6.35], axis: 6.4, half: 4.2 }, // face
    { a: [-57.2, -7.3], b: [FACADE, -7.3], axis: 6.4, half: 4.35 },
    { a: [FACADE, 7.4], b: [-57.2, 7.4], axis: 4.8, half: 4.35 },
  ];
  for (const { a, b, axis, half } of sides) {
    const frame = face(a, b);
    const top = gable(frame.length, axis);
    const hole = { s: axis, half, sill: spring, spring, rise: 5.9, fine: 20, splay: 0.55, slope: 0, deep: 1.1, open: true };
    facade(rock, frame, spring, top, STONE, [hole], [axis]);
    // Rouleaux de l'archivolte, dehors et dedans.
    for (const [grown, d, wide] of [[0.62, 0.16, 0.2], [0.3, 0.1, 0.16]]) ribbon(rock, frame, bow(axis, half + grown, spring, 5.9 + grown, 20).filter(([, h]) => h > 49 || grown < 0.5), wide, d, TRIM);
    ribbon(rock, frame, bow(axis, half - 0.24, spring, 5.65, 20), 0.2, -0.3, TRIM, -0.6);
    ribbon(rock, frame, [[2, top(2)], [axis, CREST], [frame.length - (axis > 5 && half > 4.3 ? 0 : 2), top(frame.length - 2)]], 0.24, 0.14, WEATHERED);
    const back = face(b.map((x, i) => x - frame.out[i * 2] * (i ? -1.1 : 1.1)), a.map((x, i) => x - frame.out[i * 2] * (i ? -1.1 : 1.1)));
    const thin = { ...inner(hole), s: frame.length - axis, bare: true };
    facade(rock, back, spring, (s) => top(frame.length - s), STONE, [thin], [frame.length - axis]);
  }
  // Toiture de dalles : quatre faîtes depuis la clef, quatre noues vers les angles.
  const peak = [...key, 57];
  const rim = [[-58, 0.1, CREST], [-58, -6.35, LIP], [-57.2, -7.3, LIP], [-50.8, -7.3, CREST], [FACADE, -7.3, LIP], [FACADE, 0.1, 56.6], [FACADE, 7.4, LIP], [-50.8, 7.4, CREST], [-57.2, 7.4, LIP], [-58, 6.5, LIP]];
  rim.forEach((p, i) => sheet(rock, [peak, p, rim[(i + 1) % rim.length]], WEATHERED));

  // Voûte : berceaux brisés croisés, vus d'en dessous.
  const [low, rise, cells] = [46, 7.1, 14];
  const [ru, rv] = [5.6, 6.2];
  const lift = (x, y) => low + Math.max(arch(x, 1, 1.35), arch(y, 1, 1.35)) * (rise / 1.35) + 0.6 * (1 - Math.abs(x)) * (1 - Math.abs(y));
  const vault = (i, j) => {
    const [x, y] = [i, j].map((k) => Math.sin(((2 * k) / cells - 1) * (Math.PI / 2)));
    return at([-51.4 + x * ru, key[1] + y * rv], lift(x, y));
  };
  for (let i = 0; i < cells; i += 1) for (let j = 0; j < cells; j += 1) aim(rock, [vault(i, j), vault(i + 1, j), vault(i + 1, j + 1), vault(i, j + 1)], DOWN, '#e2d8bf');
  for (const s of [-1, 1]) {
    for (let i = 0; i < cells; i += 1) {
      const spot = (k) => vault(k, s > 0 ? k : cells - k).map((x, n) => (n === 1 ? x - 0.12 : x));
      rock.beam(spot(i), spot(i + 1), 0.36, 0.34, TRIM);
    }
  }
  lathe(rock, [-51.4, key[1]], [[0, 53.2], [0.62, 53.25], [0.62, 53.75]], 14, TRIM);
  entrance({ rock, plain });
}

/** Fond du porche : mur, oculus muré et portail flamboyant. */
function entrance({ rock, plain }) {
  const frame = face([FACADE, 8.2], [FACADE, -8]);
  const axis = 8.1;
  const door = (s) => ({ s, half: 0.98, sill: 31.6, spring: 35.3, deep: 0.45, jamb: TRIM, fill: (f, o, d) => {
    pane(plain, f, o, d, DOOR);
    for (const h of [32.3, 33.5, 34.7]) ribbon(plain, f, [[s - 0.85, h], [s + 0.85, h]], 0.1, d + 0.05, IRON, d, true);
  } });
  facade(rock, frame, 29.5, (s) => 56.9 + 1.4 * (1 - Math.abs(s - axis) / axis), STONE, [
    door(axis - 1.2), door(axis + 1.2),
    { s: axis, disc: true, half: 1.75, spring: 44.9, splay: 0.3, deep: 0.35, jamb: TRIM, fill: (f, o, d) => pane(rock, f, o, d, STONE) },
  ], [axis]);
  ribbon(rock, frame, ring(axis, 44.9, 1.85, 20), 0.2, 0.1, TRIM);
  ribbon(rock, frame, [[2.4, 42.6], [frame.length - 2.4, 42.6]], 0.2, 0.18, WEATHERED);
  // Accolade, linteau gravé, fleuron.
  const ogee = [[-2.4, 35.4], [-2.35, 36.5], [-1.95, 37.6], [-1.2, 38.4], [-0.5, 38.9], [0, 39.8], [0.5, 38.9], [1.2, 38.4], [1.95, 37.6], [2.35, 36.5], [2.4, 35.4]].map(([s, h]) => [axis + s, h]);
  ribbon(rock, frame, ogee, 0.34, 0.4, TRIM);
  ribbon(rock, frame, [[axis - 4.6, 39.1], [axis + 4.6, 39.1]], 0.24, 0.3, TRIM);
  block(plain, frame, [axis - 0.9, axis + 0.9], [0, 0.06], [36.3, 37.1], '#7f8a94');
  block(rock, frame, [axis - 0.14, axis + 0.14], [0, 0.3], [39.7, 41.7], TRIM);
  for (const [h, w] of [[40.4, 0.42], [41.1, 0.34]]) block(rock, frame, [axis - w, axis + w], [0.05, 0.34], [h, h + 0.22], TRIM);
  for (const [s, h] of [[-1.9, 37.9], [-1, 38.7], [1, 38.7], [1.9, 37.9]]) block(rock, frame, [axis + s - 0.2, axis + s + 0.2], [0.1, 0.5], [h, h + 0.32], TRIM);
  for (const k of [-1, 1]) { // piédroits en faisceau sous leur bâtière
    const s = axis + k * 3.75;
    block(rock, frame, [s - 1.05, s + 1.05], [0, 0.95], [29.5, 39.1], TRIM);
    for (const e of [-0.85, -0.45, 0.45, 0.85]) block(rock, frame, [s + e - 0.09, s + e + 0.09], [0.95, 1.08], [31.6, 39], STONE);
    for (const h of [35.4, 39.1]) block(rock, frame, [s - 1.18, s + 1.18], [0, 1.14], [h, h + 0.18], WEATHERED);
    const tip = frame.on(s, 0.1, 42.9);
    const foot = [[-1.05, 0], [-1.05, 0.95], [1.05, 0.95], [1.05, 0]].map(([e, d]) => frame.on(s + e, d, 39.28));
    for (let i = 0; i < 3; i += 1) rock.quad(foot[i], foot[i + 1], tip, tip, STONE);
    for (const t of range(5)) block(rock, frame, [s - 0.26 + t * 0.03, s + 0.26 - t * 0.03], [0.86 - t * 0.17, 1.06 - t * 0.17], [39.5 + t * 0.6, 39.72 + t * 0.6], TRIM);
  }
}

/** Pans de toit en tuiles creuses, couleur un peu changeante. */
const tiled = (tile, ringOf, color = TILE) => sheet(tile, ringOf, color, UP, ['ribs', 0.44]);

/** La nef : toit, murs hauts, contreforts et chapelles. */
function nave({ rock, tile }) {
  const [start, end, axis] = [-37.3, 1.4, 0.2];
  for (const k of [-1, 1]) {
    const edge = axis + k * 9.5;
    for (let i = 0; i < 10; i += 1) {
      const [a, b] = [i, i + 1].map((n) => start + ((end - start) * n) / 10);
      const strip = [[a, edge, 57.4], [b, edge, 57.4], [b, axis, 59.2], [a, axis, 59.2]];
      tiled(tile, k < 0 ? strip : [strip[1], strip[0], strip[3], strip[2]], OLD_TILE[i % 3]);
    }
    sheet(rock, [[FACADE, k * 8, 56.9], [start, k * 8, 56.9], [start, axis, 58.3], [FACADE, axis, 58.3]], TRIM);
    const wall = k < 0 ? face([-36.2, -9.3], [-7.1, -9.3]) : face([-7.1, 9.6], [-36.2, 9.6]);
    const place = (u) => (k < 0 ? u + 36.2 : -7.1 - u);
    const lights = [-33.2, -25.7, -17.9, -10.6].map((u) => ({ s: place(u), half: 1.32, sill: 45.9, spring: 52.6, rise: 2.9, splay: 0.58, slope: 0.8, deep: 0.75, jamb: TRIM, fill: glass(true) }));
    facade(rock, wall, 44, 57.35, STONE, lights);
    ribbon(rock, wall, [[0, 57.2], [wall.length, 57.2]], 0.3, 0.22, WEATHERED);
    // Chapelles basses et leur terrasse.
    const out = k < 0 ? -13.6 : 14.2;
    const chapel = k < 0 ? face([-35, out], [-7.1, out]) : face([-7.1, out], [-35, out]);
    const spots = [-32, -25.7, -17.9, -10.6].map((u) => (k < 0 ? u + 35 : -7.1 - u));
    const low = k < 0 ? 35.8 : 38.6;
    facade(rock, chapel, 28.5, 44.6, STONE, spots.map((s, i) => ({ s, half: 0.95, sill: low, spring: low + 3, rise: 1.6, splay: 0.2, deep: 0.45, jamb: TRIM, fill: k > 0 && i !== 3 ? (f, o, d) => pane(rock, f, o, d, RUBBLE) : glass(k < 0) })));
    ribbon(rock, chapel, [[0, 44.5], [chapel.length, 44.5]], 0.26, 0.2, WEATHERED);
    sheet(rock, [[-36, k * 9.4, 45.1], [-7, k * 9.4, 45.1], [-7, out, 44.65], [-36, out, 44.65]], TRIM);
    for (const u of [-29.4, -21.6, -13.9]) {
      const s = place(u);
      buttress(rock, wall, s, 0.8, k < 0 ? 4.3 : 4.6, 44, 51.8, 57.1, STONE);
      buttress(rock, chapel, s + (k < 0 ? -1.2 : 0), 0.8, 0.45, 28.5, 43.4, 44.4, STONE);
    }
  }
  prism(rock, box(start - 0.3, start, -7.9, 8.1), 56.5, 58.6, STONE);
}

/** Toit vernissé du chœur : tuiles jaunes et brunes mêlées. */
function speckled(tile, [a, b, c, d], columns, rows, seed) {
  const spot = (i, j) => mix(mix(a, b, i / columns), mix(d, c, i / columns), j / rows);
  for (let i = 0; i < columns; i += 1) {
    for (let j = 0; j < rows; j += 1) sheet(tile, [spot(i, j), spot(i + 1, j), spot(i + 1, j + 1), spot(i, j + 1)], GLAZED[Math.floor(chance(seed + i * 17.3 + j * 5.7) * GLAZED.length)]);
  }
}

/** Bras du transept : pignon, rose, contreforts d'angle ; portail à l'est. */
function transept({ rock, plain, tile }) {
  const [RIDGE, EAVES] = [66.3, 59.4];
  const cross = [9.1, 0, RIDGE];
  for (const k of [-1, 1]) {
    const end = k * 15.25;
    const tip = [9.1, end, RIDGE];
    const flip = (points) => (k < 0 ? points : [points[1], points[0], points[3], points[2]]);
    for (const [u, corner] of [[1.8, [1.8, k * 6.5, 58.8]], [16.3, [16.3, k * 7.1, 58.8]]]) {
      const points = [[u, end, 58.8], corner, cross, tip];
      tiled(tile, flip(u < 9 ? points : [corner, points[0], tip, cross]));
    }
    tiled(tile, flip([[1.3, k * 6.5, 58.8], [1.8, k * 6.5, 58.8], cross, [1.3, 0, RIDGE]]));
    const frame = k < 0 ? face([2, end], [16.3, end]) : face([16.3, end], [2, end]);
    const axis = frame.length / 2;
    const rose = 50.6;
    const holes = [
      { s: axis, disc: true, half: 3.75, spring: rose, splay: 0.6, deep: 0.8, jamb: TRIM, fill: (f, o, d) => roseWindow(f, o, d) },
      ...[-0.55, 0.55].map((e) => ({ s: axis + e, half: 0.38, sill: 59.6, spring: 61.4, rise: 0.5, fine: 6, deep: 0.4, jamb: TRIM, fill: glass(false) })),
    ];
    facade(rock, frame, 27.5, (s) => RIDGE + 0.9 - (7.4 * Math.abs(s - axis)) / axis, CHOIR, holes, [axis]);
    ribbon(rock, frame, ring(axis, rose, 4.05, 28), 0.34, 0.24, TRIM);
    ribbon(rock, frame, [[axis - 5.3, 48.4], ...bow(axis, 4.7, 51.4, 4.75, 16), [axis + 5.3, 48.4]].slice(1, -1), 0.26, 0.26, WEATHERED);
    ribbon(rock, frame, bow(axis, 1.35, 61.4, 1.5, 8), 0.16, 0.14, TRIM);
    ribbon(rock, frame, [[0, 59.7], [axis, RIDGE + 1], [frame.length, 59.7]], 0.4, 0.3, WEATHERED, -0.6);
    ribbon(rock, frame, [[0, 45.6], [frame.length, 45.6]], 0.3, 0.3, WEATHERED);
    for (const [s, h] of [[axis, 64.3], [axis - 2.7, 60.4], [axis + 2.7, 60.4]]) ribbon(rock, frame, ring(s, h, 0.42, 8), 0.24, 0.1, TRIM);
    block(rock, frame, [axis - 0.18, axis + 0.18], [-0.3, 0.1], [RIDGE + 1, RIDGE + 2], TRIM);
    block(rock, frame, [axis - 0.45, axis + 0.45], [-0.25, 0.05], [RIDGE + 1.35, RIDGE + 1.62], TRIM);
    for (const s of [0.25, frame.length - 0.25]) { // contreforts d'angle, trois ressauts en bâtière
      gabled(rock, frame, s, 1.15, [-1.3, 0.75], 27.5, 61, CHOIR);
      gabled(rock, frame, s, 1.0, [0.75, 1.35], 27.5, 56, CHOIR);
      gabled(rock, frame, s, 0.95, [1.35, 1.9], 27.5, 49.5, CHOIR);
      block(rock, frame, [s - 1.32, s + 1.32], [0, 2.02], [45.4, 45.75], WEATHERED);
    }
    const [west, east] = [[[1.8, k * 6.5], [1.8, end]], [[16.3, k * 7.1], [16.3, end]]].map(([p, q]) => (k < 0 ? [p, q] : [q, p]));
    facade(rock, face(...west), 44, 59, CHOIR);
    facade(rock, face(east[1], east[0]), 44, 59, CHOIR);
    if (k < 0) portal({ rock, plain }, frame, axis);
  }
  // Pignon au-dessus de la nef.
  const stub = face([1.3, 6.6], [1.3, -6.5]);
  facade(rock, stub, 56.5, (s) => RIDGE + 0.2 - (7.4 * Math.abs(s - stub.length / 2)) / (stub.length / 2), CHOIR, [{ s: stub.length / 2, half: 0.5, sill: 59.8, spring: 61.7, deep: 0.2, fill: (f, o, d) => pane(plain, f, o, d, DOOR) }], [stub.length / 2]);
  for (const e of [-4.4, -1.6, 1.6, 4.4]) buttress(rock, stub, stub.length / 2 + e, 0.28, 0.5, 57, 64.6 - Math.abs(e) * 1.2, 65 - Math.abs(e) * 1.2, CHOIR);
}

/** Rose à douze rayons et douze cercles. */
function roseWindow(frame, o, d) {
  const { rock, plain } = glazier;
  pane(plain, frame, o, d, GLASS);
  const [s, h] = [o.s, o.spring];
  const draw = (points, wide) => ribbon(rock, frame, points, wide, d + 0.2, TRIM, d, true);
  draw(ring(s, h, 0.62, 12), 0.2);
  range(6).forEach((i) => draw(ring(s + 0.36 * Math.sin((i * Math.PI) / 3), h + 0.36 * Math.cos((i * Math.PI) / 3), 0.17, 6), 0.08));
  range(12).forEach((i) => {
    const angle = (i * Math.PI) / 6;
    const on = (r, a = angle) => [s + r * Math.sin(a), h + r * Math.cos(a)];
    draw([on(0.7), on(1.95)], 0.13);
    draw(ring(...on(2.5, angle + Math.PI / 12), 0.55, 8), 0.13);
  });
  draw(ring(s, h, o.half - 0.06, 24), 0.18);
}

/** Portail oriental, devant le bras du transept. */
function portal({ rock, plain }, frame, axis) {
  const sill = 30.2;
  const front = 1.5; // avancée du portail
  const step = { ...frame, on: (s, d, h) => frame.on(s, d + front, h) };
  const [left, right] = [axis - 5.6, axis + 5.6];
  const slice = { ...step, length: right - left, on: (s, d, h) => step.on(s + left, d, h) };
  const middle = axis - left;
  facade(rock, slice, 27.5, 44.4, CHOIR, [{ s: middle, half: 3.3, sill, spring: 36, rise: 4.2, fine: 16, splay: 1.15, slope: 0, deep: 1.3, jamb: TRIM, fill: (f, o, d) => {
    pane(rock, f, o, d, PALE);
    for (const k of [-1, 1]) block(plain, f, [o.s + k * 1.1 - 0.9, o.s + k * 1.1 + 0.9], [d, d + 0.08], [sill, 35.4], DOOR);
    block(rock, f, [o.s - 0.2, o.s + 0.2], [d, d + 0.3], [sill, 35.4], PALE); // trumeau et sa Vierge
    lathe(rock, atPoint(f, o.s, d + 0.5), [[0.3, 32.2], [0.34, 33.2], [0.26, 34.4], [0.13, 34.7], [0.17, 35], [0, 35.2]], 8, PALE);
    for (const [h, tall, wide, n] of [[35.5, 0.85, 1.9, 9], [36.7, 1, 1.5, 6], [38, 1.1, 0.6, 2]]) { // bas-reliefs du tympan
      block(rock, f, [o.s - wide, o.s + wide], [d, d + 0.16], [h - 0.12, h + 0.02], TRIM);
      range(n).forEach((i) => block(rock, f, [o.s - wide + ((2 * i + 0.4) * wide) / n, o.s - wide + ((2 * i + 1.6) * wide) / n], [d, d + 0.2], [h, h + tall * (0.75 + 0.2 * chance(i + h))], PALE));
    }
  } }]);
  for (const grown of [0.15, 0.55]) ribbon(rock, slice, bow(middle, 3.3 + grown, 36, 4.2 + grown, 16), 0.26, 0.14, grown > 0.4 ? WEATHERED : TRIM);
  ribbon(rock, slice, [[0, 44.2], [slice.length, 44.2]], 0.36, 0.3, WEATHERED);
  for (const k of [-1, 1]) for (const [e, d] of [[3.05, -0.25], [2.72, -0.62], [2.4, -1]]) lathe(rock, atPoint(slice, middle + k * e, d), [[0.17, 32], [0.13, 32.2], [0.13, 35.4], [0.22, 35.9]], 6, PALE);
  sheet(rock, [[0, 0], [slice.length, 0], [slice.length, -front], [0, -front]].map(([s, d]) => [...atPoint(slice, s, d), 44.4]), WEATHERED);
  for (const s of [0, slice.length]) aim(rock, [slice.on(s, 0, 27.5), slice.on(s, -front, 27.5), slice.on(s, -front, 44.4), slice.on(s, 0, 44.4)], frame.along.map((x) => (s ? x : -x)), CHOIR);
  range(7).forEach((i) => block(rock, slice, [middle - 3.4 - i * 0.2, middle + 3.4 + i * 0.2], [0, 0.6 + i * 0.32], [27.5, sill - i * 0.24], TRIM));
}
/** Point au sol d'un repère de mur. */
const atPoint = (frame, s, d) => {
  const [u, , z] = frame.on(s, d, 0);
  return [u, -z];
};

/** Chœur du XIXe siècle : abside à sept pans, chapelles, arcs-boutants. */
function choir({ rock, tile }) {
  const [start, end, radius] = [16.3, 41.6, 8];
  const angles = range(8).map((i) => ((i * 180) / 7 - 90) * (Math.PI / 180));
  const apse = angles.map((a) => polar(a, radius, [end, 0]));
  const outline = [[start, -radius], ...apse, [start, radius]];
  const eave = [[start, -7.1], ...angles.map((a) => polar(a, 7.15, [41.2, 0])), [start, 7.1]];
  // Toit.
  const [near, tip] = [[9.1, 0, 66.35], [41.2, 0, 66.35]];
  speckled(tile, [[start, -7.1, 58.9], [41.2, -7.1, 58.9], tip, near], 28, 10, 1);
  speckled(tile, [[41.2, 7.1, 58.9], [start, 7.1, 58.9], near, tip], 28, 10, 2);
  for (let i = 1; i + 2 < eave.length; i += 1) speckled(tile, [[...eave[i], 58.9], [...eave[i + 1], 58.9], tip, tip], 3, 10, 3 + i);
  for (let i = 1; i < 9; i += 1) rock.beam(at(eave[i], 59.05), at([41.2, 0], 66.45), 0.14, 0.12, WEATHERED);

  const bays = [[20, 24], [27.2, 31], [34.2, 38], [39.8, end]];
  for (let i = 0; i + 1 < outline.length; i += 1) {
    const frame = face(outline[i], outline[i + 1]);
    const long = frame.length > 8;
    const spots = long ? bays.map(([u]) => (i ? start + frame.length - u : u - start)) : [frame.length / 2];
    const lights = spots.map((s, n) => {
      const half = long && n < 3 ? 1.75 : 1.05;
      return { s, half, sill: long ? 47.2 : 46.6, spring: 53.6, rise: long && n < 3 ? 2.3 : 1.9, splay: 0.3, deep: 0.55, jamb: TRIM, fill: glass(true) };
    });
    const twins = long ? [] : [-0.62, 0.62].map((e) => ({ s: frame.length / 2 + e, half: 0.46, sill: 38.6, spring: 41.4, rise: 0.75, fine: 6, deep: 0.35, jamb: TRIM, fill: glass(false) }));
    facade(rock, frame, 27, 58.3, CHOIR, [...lights, ...twins]);
    for (const { s, half, spring, rise } of lights) ribbon(rock, frame, bow(s, half + 0.35, spring, rise + 0.4, 10), 0.22, 0.2, TRIM);
    ribbon(rock, frame, [[0, 58.15], [frame.length, 58.15]], 0.42, 0.4, WEATHERED);
    ribbon(rock, frame, [[0, 45.5], [frame.length, 45.5]], 0.32, 0.3, WEATHERED);
    balustrade(rock, frame, 0.22, 58.35, 59.65, 0.6);
  }
  sheet(rock, outline.map((p) => [...p, 58.3]), WEATHERED);

  // Contreforts rayonnants de l'abside, à deux ressauts.
  angles.forEach((angle, i) => {
    const [a, b] = [-1, 1].map((k) => polar(angle + Math.PI / 2, k * 0.55, polar(angle, radius - 0.15, [end, 0])));
    const frame = face(b, a);
    const outward = frame.out[0] * Math.cos(angle) - frame.out[2] * Math.sin(angle) > 0 ? frame : face(a, b);
    const mid = outward.length / 2;
    gabled(rock, outward, mid, 0.42, [-0.1, 0.7], 57.8, 60.8, CHOIR, 1.5);
    if (i === 0 || i === 7) return;
    gabled(rock, outward, mid, 0.55, [0, 1.75], 27, 53.6, CHOIR);
    gabled(rock, outward, mid, 0.6, [1.75, 3.2], 27, 49, CHOIR);
    block(rock, outward, [mid - 0.72, mid + 0.72], [0, 3.32], [45.4, 45.75], WEATHERED);
  });

  // Chapelles latérales sous les arcs-boutants.
  for (const k of [-1, 1]) {
    const low = [[17, k * 8], [17, k * 15], [39, k * 15], [42.3, k * 12.2], [42.3, k * 8]];
    const plan = k < 0 ? low : [...low].reverse();
    plan.forEach((a, i) => {
      const b = plan[(i + 1) % 5];
      if (Math.abs(a[1]) === 8 && Math.abs(b[1]) === 8) return;
      const frame = face(a, b);
      const spots = frame.length > 9 ? [20.4, 27.2, 34.2].map((u) => (k < 0 ? u - 17 : 39 - u)) : frame.length < 4.5 ? [frame.length / 2] : [];
      facade(rock, frame, 27, 45.1, CHOIR, spots.map((s) => ({ s, half: 0.95, sill: k < 0 ? 35.5 : 40.4, spring: k < 0 ? 40.6 : 42.4, rise: 1.4, splay: 0.2, deep: 0.45, jamb: TRIM, fill: glass(k < 0) })));
      for (const s of spots) ribbon(rock, frame, bow(s, 1.2, k < 0 ? 40.6 : 42.4, 1.75, 8), 0.2, 0.16, TRIM);
      ribbon(rock, frame, [[0, 45.1], [frame.length, 45.1]], 0.4, 0.35, WEATHERED);
      balustrade(rock, frame, 0.15, 45.3, 46.2, 0.62);
    });
    sheet(rock, plan.map((p) => [...p, 45.4]), WEATHERED);
    const wall = k < 0 ? face([start, -radius], [end, -radius]) : face([end, radius], [start, radius]);
    for (const u of [23.7, 30.7, 37.7]) {
      const s = k < 0 ? u - start : end - u;
      gabled(rock, wall, s, 0.42, [-0.1, 0.7], 57.8, 60.8, CHOIR, 1.5);
      gabled(rock, wall, s, 0.6, [0, 1.6], 45, 53.4, CHOIR);
      gabled(rock, wall, s, 0.75, [5.8, 7.8], 27, 53, CHOIR);
      gabled(rock, wall, s, 0.7, [7.8, 8.8], 27, 48, CHOIR);
      block(rock, wall, [s - 0.9, s + 0.9], [6.8, 8.92], [45, 45.4], WEATHERED);
      flyer(rock, wall, s, 0.42, [1.4, 6]);
    }
  }
}

/** Arc-boutant : dessus presque plat, dessous en quart de cercle. */
function flyer(rock, { on, along }, s, half, [near, away]) {
  const n = 8;
  const under = (d) => 46.7 + Math.sqrt(Math.max(0, 1 - ((d - near) / (away - near)) ** 2)) * 4.1;
  const over = (d) => 52.1 - ((d - near) / (away - near)) * 1.4;
  for (let i = 0; i < n; i += 1) {
    const [a, b] = [i, i + 1].map((k) => near + (away - near) * Math.sin((k * Math.PI) / (2 * n)));
    for (const k of [-1, 1]) aim(rock, [on(s + k * half, a, under(a)), on(s + k * half, b, under(b)), on(s + k * half, b, over(b)), on(s + k * half, a, over(a))], along.map((x) => x * k), CHOIR);
    aim(rock, [on(s - half, a, under(a)), on(s + half, a, under(a)), on(s + half, b, under(b)), on(s - half, b, under(b))], DOWN, CHOIR);
  }
  aim(rock, [on(s - half - 0.08, near, 52.15), on(s + half + 0.08, near, 52.15), on(s + half + 0.08, away, 50.75), on(s - half - 0.08, away, 50.75)], UP, WEATHERED);
}

/** Balustrade ajourée. */
function balustrade(rock, frame, d, low, high, pitch) {
  const n = Math.round(frame.length / pitch);
  block(rock, frame, [0, frame.length], [d - 0.2, d + 0.06], [high - 0.2, high], WEATHERED);
  block(rock, frame, [0, frame.length], [d - 0.2, d + 0.06], [low, low + 0.14], TRIM);
  for (let i = 0; i < n; i += 1) {
    const s = ((i + 0.5) * frame.length) / n;
    aim(rock, [frame.on(s - 0.1, d, low), frame.on(s + 0.1, d, low), frame.on(s + 0.1, d, high - 0.15), frame.on(s - 0.1, d, high - 0.15)], frame.out, TRIM);
  }
}

/** Sacristie, terrasses basses et galerie du cloître, contre le flanc ouest. */
function westSide({ rock, plain, tile }) {
  const [u0, u1, v0, v1] = [23.5, 38.3, 18, 30.1];
  box(u0, u1, v0, v1).forEach((a, i, all) => {
    const frame = face(a, all[(i + 1) % 4]);
    const spots = [0.17, 0.5, 0.83].map((k) => k * frame.length);
    facade(rock, frame, 29, 39.4, CHOIR, spots.map((s) => ({ s, half: 0.8, sill: 33.4, spring: 36.4, rise: 1.2, splay: 0.15, deep: 0.35, jamb: TRIM, fill: glass(false) })));
    ribbon(rock, frame, [[0, 39.3], [frame.length, 39.3]], 0.3, 0.25, WEATHERED);
    for (const s of [0.3, frame.length / 3, (frame.length * 2) / 3, frame.length - 0.3]) buttress(rock, frame, s, 0.35, 0.8, 29, 37.4, 38.6, CHOIR);
  });
  const [p, q] = [[28.7, 24, 43.7], [33.1, 24, 43.7]];
  const [a, b, c, d] = box(u0, u1, v0, v1).map((x) => [...x, 39.6]);
  for (const slope of [[a, b, q, p], [b, c, q], [c, d, p, q], [d, a, p]]) sheet(tile, slope, SLATE);
  prism(rock, [[2, 15.2], [23, 15], [38, 15], [38, 18], [23, 18.2], [21.7, 24.4], [17.9, 24.4], [15.8, 18.5], [3.1, 18.6]], 29, 35.9, CHOIR, null);
  sheet(rock, [[2, 15.2, 35.9], [38, 15, 35.9], [38, 18, 35.9], [3.1, 18.6, 35.9]], WEATHERED);
  sheet(rock, [[15.8, 18.3, 35.9], [21.7, 18.3, 35.9], [21.7, 24.4, 35.9], [17.9, 24.4, 35.9]], WEATHERED);

  // Cloître : cinq grandes baies à remplage sur la cour, terrasse au-dessus.
  const walk = face([-2.8, 18.8], [-25.4, 18.8]);
  const [n, ground] = [5, 31.4];
  facade(rock, walk, 30, 38.3, RUBBLE, range(n).map((i) => ({
    s: ((i + 0.5) * walk.length) / n, half: 1.75, sill: i === 2 ? ground : ground + 1, spring: 34.4, rise: 2.2, fine: 12, splay: 0.35, slope: 0, deep: 0.7, jamb: TRIM,
    fill: (f, o, depth) => cloisterLight(f, o, depth, i === 2),
  })));
  for (const i of range(n + 1)) buttress(rock, walk, (i * walk.length) / n, 0.42, 0.7, 30, 36.2, 37.4, STONE);
  ribbon(rock, walk, [[0, 37.6], [walk.length, 37.6]], 0.3, 0.3, WEATHERED);
  facade(rock, face([-25.4, 18.8], [-32.6, 21.2]), 30, 38.3, RUBBLE);
  facade(rock, face([-32.6, 21.2], [-34.4, 16]), 30, 38.3, RUBBLE);
  sheet(rock, [[2, 14.2, 37.8], [2, 16, 37.8], [-2.8, 18.8, 37.8], [-25.4, 18.8, 37.8], [-32.6, 21.2, 37.8], [-34.4, 16, 37.8], [-34.4, 14.2, 37.8]], TRIM);
  facade(rock, face([2, 16], [-2.8, 18.8]), 30, 38, RUBBLE);
}

/** Remplage du cloître : trois formes et leurs cercles, ouvertes sur l'ombre de la galerie. */
function cloisterLight(frame, o, d, gate) {
  const { rock, plain } = glazier;
  pane(plain, frame, o, d - 0.6, DARK);
  const draw = (points, wide = 0.13) => ribbon(rock, frame, points, wide, d, TRIM, d - 0.1, true);
  const { s, half, spring, sill } = o;
  draw(ring(s, spring + 1.1, 0.56, 12));
  for (const k of [-1, 1]) draw(ring(s + k * half * 0.5, spring + 0.25, 0.4, 10));
  for (const k of [-2, 0, 2]) draw(bow(s + (k * half) / 3, half / 3, spring - 0.75, half * 0.36, 6), 0.11);
  if (gate) range(10).forEach((i) => plain.beam(frame.on(s - half + ((i + 0.5) * half) / 5, d, sill), frame.on(s - half + ((i + 0.5) * half) / 5, d, spring - 0.8), 0.05, 0.05, IRON));
  else for (const k of [-1, 1]) draw([[s + (k * half) / 3, sill], [s + (k * half) / 3, spring - 0.7]]);
}

// ————— Faculté de médecine —————

/** Fenêtre à chambranle, petits bois blancs et corniche ; `blind` : baie murée ; `simple` : une croisée seule, côté cour. */
const casement = (s, sill, top, half, { blind = false, hood = true, round = false, simple = false } = {}) => ({
  s, half, sill, spring: round ? top - half : top, rise: round ? half : 0, fine: 8, deep: blind ? 0.2 : 0.32, jamb: TRIM, hood, simple,
  fill: (frame, o, d) => {
    const { rock, plain } = glazier;
    if (blind) return pane(rock, frame, o, d, RUBBLE);
    pane(plain, frame, o, d, PANE);
    const bar = (points, wide) => ribbon(plain, frame, points, wide, d + 0.05, WHITE, d, true);
    bar([[s, sill], [s, top]], 0.14);
    if (simple) {
      bar([[s - half, sill + (top - sill) * 0.66], [s + half, sill + (top - sill) * 0.66]], 0.14);
      return null;
    }
    for (const k of [-0.5, 0.5]) bar([[s + k * half, sill], [s + k * half, o.spring]], 0.05);
    const rows = Math.max(1, Math.round((top - sill) / 0.75));
    range(rows - 1).forEach((i) => bar([[s - half, sill + ((i + 1) * (top - sill)) / rows], [s + half, sill + ((i + 1) * (top - sill)) / rows]], i === rows - 2 ? 0.14 : 0.05));
    return null;
  },
});

/** Mur de la faculté : fenêtres encadrées, bandeaux aux étages. */
function ward(parts, a, b, low, high, windows, bands = [], color = RUBBLE) {
  const { rock } = parts;
  const frame = face(geo(a), geo(b));
  facade(rock, frame, low, high, color, windows);
  for (const { s, half, sill, spring, rise, hood, simple } of windows) {
    const top = spring + (rise ?? 0);
    ribbon(rock, frame, [[s - half - 0.12, sill], [s - half - 0.12, top + 0.12], [s + half + 0.12, top + 0.12], [s + half + 0.12, sill]], 0.24, 0.07, TRIM, 0, true);
    if (!simple) ledge(rock, frame, [s - half - 0.32, s + half + 0.32], 0.16, [sill - 0.22, sill], TRIM);
    if (hood) ledge(rock, frame, [s - half - 0.4, s + half + 0.4], 0.3, [top + 0.42, top + 0.62], WEATHERED);
  }
  for (const h of bands) ribbon(rock, frame, [[0, h], [frame.length, h]], 0.22, 0.12, TRIM);
  return frame;
}

/** Galerie de mâchicoulis : corbeaux à `courses` assises et petits arcs. */
function machicolation(rock, frame, [from, to], [corbel, spring, top], reach = 1.05, courses = 3) {
  const n = Math.round((to - from) / 1.3);
  const pitch = (to - from) / n;
  const { on } = frame;
  for (let i = 0; i <= n; i += 1) {
    const s = from + i * pitch;
    range(courses).forEach((k) => {
      const h = corbel + ((spring - corbel) * k) / courses;
      block(rock, frame, [s - 0.2, s + 0.2], [0, (reach * (k + 1)) / courses], [h, h + (spring - corbel) / courses], TRIM, [false, true]);
    });
    if (i === n) break;
    const curve = [[s, spring], [s + 0.2, spring], ...bow(s + pitch / 2, pitch / 2 - 0.2, spring, pitch / 2 - 0.1, 4).slice(1, -1), [s + pitch - 0.2, spring], [s + pitch, spring]];
    for (let j = 0; j + 1 < curve.length; j += 1) {
      const [[a, ha], [b, hb]] = [curve[j], curve[j + 1]];
      rock.quad(on(a, reach, ha), on(b, reach, hb), on(b, reach, top), on(a, reach, top), RUBBLE);
      aim(rock, [on(a, 0, ha), on(b, 0, hb), on(b, reach, hb), on(a, reach, ha)], DOWN, RUBBLE);
    }
  }
  for (const [s, k] of [[from, -1], [to, 1]]) aim(rock, [on(s, 0, spring), on(s, reach, spring), on(s, reach, top), on(s, 0, top)], frame.along.map((x) => x * k), RUBBLE);
  block(rock, frame, [from, to], [reach - 0.4, reach + 0.12], [top, top + 0.18], WEATHERED);
  aim(rock, [on(from, 0, top), on(to, 0, top), on(to, reach, top), on(from, reach, top)], UP, WEATHERED);
}

/** Polygone de toit donné par ses sommets [est, nord, altitude]. */
const slope = (tile, points, color = TILE) => tiled(tile, points.map(([e, n, h]) => [...geo([e, n]), h]), color);
const every = (from, step, count) => range(count).map((i) => from + i * step);

function faculty(parts) {
  const { rock, tile } = parts;
  // Façade sud, rue de l'École-de-Médecine ; le portail est à 41 m à l'ouest de la nef.
  const [corner, far_] = [[-88.6, -46.2], [-6, -48.2]];
  const front = -41 - corner[0];
  const axes = range(17).map((i) => front + (i - 9) * 4.9).filter((s) => s > 2 && s < 80);
  const wing = (s) => (s > 78 ? 0.45 : 0.72);
  const south = ward(parts, corner, far_, 30.5, 53.9, [
    ...axes.filter((s) => Math.abs(s - front) > 1).map((s) => casement(s, 38.2, 41.2, wing(s))),
    ...axes.map((s, i) => casement(s, 43.6, 46.9, 0.78, { blind: s > front + 8 && i % 5 !== 1 })),
    ...axes.map((s, i) => casement(s, 49.1, 50.5, 0.5, { hood: false, blind: s > front + 4 && i % 3 === 0 })),
    { s: front, half: 1.35, sill: 37.5, spring: 40.5, rise: 1.35, fine: 12, deep: 0.8, jamb: TRIM, fill: (f, o, d) => {
      pane(parts.plain, f, o, d, GREEN_DOOR);
      for (const k of [-0.6, 0.6]) for (const [h0, h1] of [[37.9, 39], [39.3, 40.2]]) block(parts.plain, f, [o.s + k - 0.45, o.s + k + 0.45], [d, d + 0.06], [h0, h1], GREEN_DOOR);
    } },
  ], [42.4, 48.2]);
  machicolation(rock, south, [12, south.length - 1], [50.5, 51.8, 53.5]);
  doorway(parts, south, front);

  // Aile ouest, boulevard Henri-IV : partie récente au nord, ancienne au sud.
  const [north, joint, west] = [[-59, 47], [-71.4, 14.8], [-93, -41.4]];
  const plain = range(8).flatMap((i) => [[48.4, 50.8], [44.4, 46.9], [39.6, 42.4]].map(([sill, top]) => shutters(4 + i * 4, sill, top, sill > 43)));
  ward(parts, north, joint, 32.5, 54, plain, [43.4, 52.4], '#e4dcc6');
  const bays = every(3, 4.05, 14).filter((s) => s < 59);
  const old = ward(parts, joint, west, 33.5, 53.9, [
    ...bays.map((s) => casement(s, 49.5, 50.7, 0.52, { hood: false, simple: true })),
    ...bays.map((s, i) => casement(s, 44, 46.8, 0.68, { blind: i % 2 === 1, round: i % 2 === 1 })),
    ...bays.map((s, i) => (i === 11 ? casement(s, 38.3, 42, 0.85, { round: true, blind: true, hood: false }) : casement(s, 39.4, 42, 0.62, { round: true, hood: false }))),
  ], [43.3, 47.9, 38.8]);
  machicolation(rock, old, [0.3, old.length - 0.3], [50.9, 51.9, 53.6], 0.85, 2);
  // Angle arrondi, au carrefour.
  const curve = [[-93, -41.4], [-92.4, -43.4], [-91, -45.2], [-88.6, -46.2]].map(geo);
  range(3).forEach((i) => {
    const frame = face(curve[i], curve[i + 1]);
    facade(rock, frame, 33.5, 53.9, RUBBLE);
    for (const h of [43, 48]) ribbon(rock, frame, [[0, h], [frame.length, h]], 0.22, 0.12, TRIM);
  });
  // Pignon nord et murs tournés vers les cours.
  ward(parts, [-48.2, 42.8], north, 31, 54, [casement(3, 48.4, 50.6, 0.7), casement(8.2, 48.4, 50.6, 0.7), casement(3, 44.2, 46.6, 0.7), casement(8.2, 44.2, 46.6, 0.7)], [], '#e4dcc6');
  const rows = (axis, levels, half = 0.6) => axis.flatMap((s) => levels.map(([sill, top]) => casement(s, sill, top, half, { hood: false, simple: true })));
  ward(parts, [-60.1, 12.1], [-48.2, 42.8], 31, 54, rows(every(3, 4.1, 8), [[48.4, 50.4], [44.2, 46.4], [40, 42.2]]), [], '#e4dcc6');
  ward(parts, [-79.4, -33.5], [-61.5, 12.7], 31, 54, rows(every(3, 4.2, 11), [[50.2, 51.4], [45.6, 47.6]], 0.5));

  // Aile sud, côté cour : trois hauteurs de toit.
  ward(parts, [-33.1, -36.2], [-49.2, -35.7], 31, 53.5, rows(every(2.6, 5.2, 3), [[50, 51.4], [44.2, 47], [38.4, 40.8]], 0.65), [42.8, 48.4]);
  ward(parts, [-61.3, -35], [-79.4, -33.5], 31, 53.5, rows(every(3, 4.2, 3), [[50, 51.2], [45, 47]], 0.5));
  ward(parts, [-23.3, -36.5], [-33.1, -36.2], 31, 50.2, rows([2.6, 7.2], [[44.2, 47], [38.4, 40.8]], 0.65), [42.8]);
  ward(parts, [-8.6, -37], [-23.3, -36.5], 31, 46.3, rows([3, 7.4, 11.8], [[39.4, 41.6]], 0.5));
  for (const [p, q, low, high] of [[[-33.3, -47.4], [-33.1, -36.2], 50, 54], [[-23.7, -47.6], [-23.3, -36.5], 46, 50.4]]) {
    const frame = face(geo(p), geo(q));
    facade(rock, frame, low, (s) => high + (low < 48 ? 3.6 : 1.7) * (low < 48 ? 1 - s / frame.length : 1 - Math.abs(s / frame.length - 0.45) * 1.8), RUBBLE, [], [frame.length * 0.45]);
  }
  // Aile du milieu, sur la cour des cyprès.
  const court = [[50.7, 52, 0.42], [46.6, 48.6, 0.62], [42.6, 44.8, 0.62], [38.8, 40.8, 0.6]];
  ward(parts, [-49.2, -35.7], [-48.3, 0.8], 31, 53.7, [
    ...every(3.4, 4.9, 7).flatMap((s, i) => court.filter((_, k) => (i + k) % 5 !== 4).map(([sill, top, half]) => casement(s, sill, top, half, { hood: false, simple: true }))),
    ...[19, 22.4].map((s) => ({ s, half: 0.8, sill: 31.6, spring: 33.4, rise: 0.8, deep: 0.9, jamb: TRIM, fill: (f, o, d) => pane(parts.plain, f, o, d, DARK) })),
  ], [49.8]);
  ward(parts, [-61.8, -0.5], [-62.8, -35.2], 31, 53.7, rows(every(3, 4.6, 7), [[50, 51.4], [45, 47]], 0.5));

  // Toits.
  const [bend, east] = [[-87.3, -40.4, 56.2], [-33.3, -42.6, 55.8]];
  slope(tile, [[-89.8, -46.3, 53.9], [-33.4, -47.5, 53.9], east, bend]);
  slope(tile, [[-33.1, -36.1, 53.5], [-79.4, -33.4, 53.9], bend, east]);
  slope(tile, [[-33.4, -47.6, 54], [-23.7, -47.7, 54], [-23.3, -36.4, 50.2], [-33.1, -36.1, 50.2]].reverse());
  slope(tile, [[-23.7, -47.7, 50.8], [-6, -48.2, 50.8], [-8.6, -36.9, 46.3], [-23.3, -36.4, 46.3]].reverse(), '#d9a088');
  slope(tile, [[-93.8, -43, 53.9], [-89.8, -46.3, 53.9], bend, bend]);
  slope(tile, [[-70.8, 16.2, 53.9], [-93.8, -43, 53.9], bend, [-65.9, 14.4, 56.2]]);
  slope(tile, [[-79.4, -33.4, 53.9], [-61.4, 12.7, 53.9], [-65.9, 14.4, 56.2], bend]);
  slope(tile, [[-59.2, 47.2, 54], [-70.9, 16.2, 54], [-65.6, 14.2, 56.3], [-55.7, 39.5, 56.3]]);
  slope(tile, [[-60, 12, 54], [-48, 42.8, 54], [-55.7, 39.5, 56.3], [-65.6, 14.2, 56.3]], '#dba48b');
  slope(tile, [[-48, 42.8, 54], [-59.2, 47.2, 54], [-55.7, 39.5, 56.3], [-55.7, 39.5, 56.3]]);
  slope(tile, [[-49, -36, 53.6], [-48.2, 0.8, 53.6], [-54.7, 0.4, 55.4], [-55.9, -36, 55.4]], '#dba48b');
  slope(tile, [[-61.9, -0.5, 53.6], [-62.8, -36, 53.6], [-55.9, -36, 55.4], [-54.7, 0.4, 55.4]]);
  // Surélévation au droit de l'escalier, souches de cheminée.
  prism(rock, [[-61.3, -36.9], [-50.6, -37.4], [-50.3, -32.6], [-61.3, -32.1]].map(geo), 53, 55, RUBBLE, null);
  slope(tile, [[-50.3, -37.5, 55], [-50.1, -32.5, 55], [-55.9, -32.3, 56.5], [-56.1, -37.3, 56.5]]);
  slope(tile, [[-61.5, -32, 55], [-61.5, -37, 55], [-56.1, -37.3, 56.5], [-55.9, -32.3, 56.5]]);
  for (const [e, n] of [[-56.5, -15], [-59, -2], [-66, 4], [-76, -16], [-64, 27], [-76, -41]]) prism(rock, box(-0.4, 0.4, -0.7, 0.7).map(([a, b]) => geo([e + a, n + b])), 54, 57.2, TRIM);
  northBlock(parts);
  theatre(parts);
  stairs(parts);
}

/** Fenêtre large de la partie récente, volet de bois baissé. */
const shutters = (s, sill, top, wood) => ({ s, half: 1.1, sill, spring: top, deep: 0.3, jamb: TRIM, hood: false, fill: (frame, o, d) => {
  pane(glazier.plain, frame, o, d, wood ? '#8a5a44' : PANE);
  range(2).forEach((i) => ribbon(glazier.plain, frame, [[s - 1.1, sill + 0.8 + i * 0.8], [s + 1.1, sill + 0.8 + i * 0.8]], 0.08, d + 0.04, wood ? '#70463a' : WHITE, d, true));
} });

/** Portail de la faculté : pilastres, fronton cintré sculpté, statues de Lapeyronie et de Barthez. */
function doorway({ rock, plain }, frame, s) {
  block(rock, frame, [s - 4.6, s + 4.6], [0, 4], [31, 37.55], TRIM, [true, false]); // tête du pont sur le fossé
  for (const k of [-1, 1]) {
    block(rock, frame, [s + k * 2.05 - 0.62, s + k * 2.05 + 0.62], [0, 0.3], [37.5, 43], PALE);
    for (const h of [38.4, 39.4, 40.4, 41.4]) block(rock, frame, [s + k * 2.5 - 0.3, s + k * 2.5 + 0.3], [0.3, 0.36], [h, h + 0.8], PALE);
    block(rock, frame, [s + k * 1.8 - 0.4, s + k * 1.8 + 0.4], [0.2, 0.42], [40.3, 40.6], TRIM);
    block(rock, frame, [s + k * 2.15 - 0.2, s + k * 2.15 + 0.2], [0.3, 0.6], [42, 43], TRIM);
    block(rock, frame, [s + k * 2.4 - 0.75, s + k * 2.4 + 0.75], [0, 0.65], [43, 43.3], WEATHERED);
    // Statue assise : socle, siège, jambes, buste, tête.
    const p = s + k * 3.6;
    block(rock, frame, [p - 0.95, p + 0.95], [0.8, 2.5], [37.5, 38.5], PALE);
    block(rock, frame, [p - 1.08, p + 1.08], [0.68, 2.62], [38.5, 38.75], TRIM);
    block(plain, frame, [p - 0.6, p + 0.6], [0.8, 1.9], [38.75, 39.8], BRONZE);
    block(plain, frame, [p - 0.42, p + 0.42], [1.6, 2.25], [38.75, 39.75], BRONZE);
    const spot = atPoint(frame, p, 1.3);
    lathe(plain, spot, [[0.62, 39.7], [0.5, 40.4], [0.52, 40.9], [0.16, 41.1], [0.24, 41.35], [0.18, 41.65], [0, 41.75]], 10, BRONZE);
  }
  ribbon(rock, frame, bow(s, 1.55, 40.5, 1.55, 12), 0.4, 0.22, PALE);
  const curve = range(13).map((i) => [s - 2.4 + i * 0.4, 43.2 + 1.35 * Math.sin((i * Math.PI) / 12)]);
  for (let i = 0; i + 1 < curve.length; i += 1) {
    const [[a, ha], [b, hb]] = [curve[i], curve[i + 1]];
    rock.quad(frame.on(a, 0.25, 41.9), frame.on(b, 0.25, 41.9), frame.on(b, 0.25, hb), frame.on(a, 0.25, ha), PALE);
  }
  ribbon(rock, frame, curve, 0.32, 0.7, WEATHERED);
  range(9).forEach((i) => block(rock, frame, [s - 1.5 + i * 0.34, s - 1.24 + i * 0.34], [0.25, 0.36 + 0.14 * chance(i)], [42.25, 42.75 + 0.7 * Math.sin(((i + 0.5) * Math.PI) / 9)], TRIM));
}

/** Corps de bâtiment au nord de la cour, et constructions basses alentour. */
function northBlock(parts) {
  const { rock, tile } = parts;
  const low = [[-65.2, -0.4], [-49.4, 0.8], [-49.3, 4.5], [-44.7, 4.1], [-44.3, 11.6], [-56.4, 12.3], [-61, 13]];
  prism(rock, low.map(geo), 31, 53.2, RUBBLE, null);
  ward(parts, [-44.7, 4], [-44.25, 11.6], 31, 53.25, [casement(3.7, 48.6, 50.8, 0.7, { hood: false })]);
  ward(parts, [-44.25, 11.7], [-56.4, 12.4], 31, 53.25, [3, 6.5, 10].map((s) => casement(s, 48.4, 50.6, 0.65, { hood: false })));
  const peak = [-57.1, 4.6, 56.2];
  slope(tile, [[-44.2, 11.7, 53.2], [-56.6, 12.4, 53.2], [-56.8, 8.6, 54.6], [-44.4, 7.8, 54.6]]);
  slope(tile, [[-49.3, 4.3, 53.2], [-44.5, 4, 53.2], [-44.4, 7.8, 54.6], [-56.8, 8.6, 54.6]]);
  slope(tile, [[-49.3, 0.7, 53.2], [-49.3, 4.5, 53.2], peak, [-57.4, 0.4, 55.6]], '#d2ab92');
  slope(tile, [[-56.5, 12.4, 53.4], [-61, 13, 53.4], [-64.8, -0.4, 53.6], peak], '#d2ab92');
  slope(tile, [[-65, -0.6, 53.6], [-57.4, 0.3, 54.6], peak, peak], '#d2ab92');
  // Annexe et appentis des petites cours.
  prism(rock, [[-65.9, 1.4], [-60.1, 12.1], [-55.1, 15.9], [-58.2, 17], [-61.5, 12.7]].map(geo), 32, 52.1, TRIM);
  for (const [points, top] of [
    [[[-63.8, -1.7], [-66.6, -0.5], [-78.6, -31], [-76.5, -31.8]], 42.8],
    [[[-75.9, -34.9], [-62.8, -35.2], [-62.7, -32.8], [-75.9, -32.1]], 41],
    [[[-71.8, -20.5], [-62.4, -20.5], [-62.2, -15.1], [-69.1, -14.6]], 37.4],
    [[[-51.2, 12.5], [-49.1, 37.7], [-50.1, 37.9], [-58.2, 17]], 34.9],
    [[[-51.1, 12.4], [-44.6, 12], [-44, 23.6], [-50.2, 24]], 37],
    [[[-44.6, 12], [-41.3, 11.8], [-41, 16.4], [-44.3, 16.6]], 35.6],
    [[[-49.4, 0.9], [-45, 0.2], [-45.2, 4.2], [-49.3, 4.5]], 41.3],
    [[[-48.5, -5.3], [-45.1, -5.3], [-45, -1.2], [-48.4, -1.1]], 37.6],
    [[[-21.7, -7.1], [-17.4, -7.7], [-16, -2.4], [-21.3, -2.7]], 36.8],
  ]) {
    const plan = points.map(geo);
    prism(rock, plan, 30, top, TRIM, WEATHERED);
  }
}

/** Amphithéâtre d'anatomie : façade à fronton surbaissé percée de trois arcades. */
function theatre(parts) {
  const { rock, plain, tile } = parts;
  const hall = [[-45, -1.3], [-21.3, -2.8], [-18.7, -1.2], [-21.8, 10.4], [-44.4, 11.7]].map(geo);
  prism(rock, hall, 30, 44.9, PALE, WEATHERED);
  belt(rock, hall, 44.6, 44.95, 0.2);
  const [cap, ridge] = [[-32.3, 9.6, 46.4], [-32.9, -0.8, 46.4]];
  slope(tile, [[-41.5, 0, 45], ridge, cap, [-41, 9.8, 45]], OLD_TILE[0]);
  slope(tile, [ridge, [-21.4, -1.4, 45], [-22, 8.8, 45], cap], OLD_TILE[1]);
  const pediment = face(hall[0], hall[1]);
  facade(rock, pediment, 40, (s) => 45 + 1.7 * (1 - Math.abs((2 * s) / pediment.length - 1)), PALE, [], [pediment.length / 2]);

  const [a, b] = [[-45.2, -6.3], [-21.7, -7.9]].map(geo);
  const frame = face(a, b);
  const middle = frame.length / 2;
  const top = (s) => 39.5 + 3.4 * (1 - Math.abs(s / middle - 1));
  const gallery = (s, half, spring) => ({ s, half, sill: 31.8, spring, rise: half, fine: 14, splay: 0.12, slope: 0, deep: 1, jamb: PALE });
  facade(rock, frame, 30, top, PALE, [gallery(4, 1.55, 35), gallery(middle, 2, 35.3), gallery(frame.length - 4, 1.55, 35)], [middle]);
  for (const h of every(32.5, 0.62, 6)) ribbon(rock, frame, [[0, h], [1.6, h]], 0.05, 0.02, WEATHERED, 0, true);
  ribbon(rock, frame, [[0, 39.5], [middle, 42.9], [frame.length, 39.5]], 0.5, 0.5, TRIM);
  ribbon(rock, frame, [[0, 38.9], [middle, 42.25], [frame.length, 38.9]], 0.2, 0.2, TRIM);
  // Lettres de l'inscription : de simples traits de bronze.
  range(17).filter((i) => i !== 8).forEach((i) => {
    const s = middle - 4.9 + i * 0.58;
    block(plain, frame, [s, s + 0.34], [0, 0.05], [39.3, 39.8], '#a08a5c');
  });
  const inside = face(...[[-45.2, -3.2], [-21.7, -4.8]].map(geo));
  facade(rock, inside, 30, 39, TRIM);
  block(rock, inside, [middle - 0.45, middle + 0.45], [0.8, 1.7], [31.6, 33], PALE);
  lathe(plain, atPoint(inside, middle, 1.25), [[0.3, 33], [0.34, 34], [0.12, 34.6], [0.18, 34.9], [0, 35.1]], 8, BRONZE);
  sheet(rock, [a, b, inside.b, inside.a].map((p) => [...p, 31.8]), TRIM);
  for (const s of [middle - 3.1, middle + 3.1]) block(rock, inside, [s - 0.3, s + 0.3], [0, 2.1], [31.8, 39], TRIM);
  slope(tile, [[-45.2, -6.3, 39.5], [-33.4, -7.1, 42.9], [-33.1, -1.9, 42.9], [-44.8, -1.3, 39.5]], OLD_TILE[2]);
  slope(tile, [[-33.4, -7.1, 42.9], [-21.7, -7.9, 39.5], [-21.3, -2.8, 39.5], [-33.1, -1.9, 42.9]], OLD_TILE[0]);
  for (const [p, q] of [[[-44.8, -1.3], [-45.2, -6.3]], [[-21.7, -7.9], [-21.3, -2.8]]]) facade(rock, face(geo(p), geo(q)), 30, 39.5, PALE);
  range(3).forEach((i) => block(rock, frame, [2, frame.length - 2], [0, 0.5 + i * 0.4], [30.5, 31.8 - i * 0.18], TRIM));
}

/** Escalier à double volée et terrasse, au sud de la cour. */
function stairs({ rock, plain }) {
  const TOP = 37.5;
  const back = -36.4;
  const deck = face(geo([-18.2, -33.2]), geo([-49.1, -32.3]));
  const dim = (f, o, d) => pane(plain, f, o, d, '#8c7f68');
  const gate = (s, half, spring) => ({ s, half, sill: 31.4, spring, rise: half, fine: 12, deep: 1.6, jamb: TRIM, fill: dim });
  facade(rock, deck, 30, TOP + 0.95, STONE, [gate(5, 1.6, 34), gate(28.4, 1.75, 34.2)]);
  sheet(rock, [[-18.2, -33.2], [-49.1, -32.3], [-49.2, back + 0.6], [-18.3, back]].map((p) => [...geo(p), TOP]), TRIM);
  facade(rock, face(geo([-18.3, back]), geo([-18.2, -33.2])), 30, TOP + 0.95, STONE);
  const centre = face(geo([-30.1, -30.4]), geo([-37.9, -30]));
  facade(rock, centre, 30, TOP + 0.95, STONE, [gate(centre.length / 2, 1.5, 34)]);
  sheet(rock, [[-30.1, -33], [-30.1, -30.4], [-37.9, -30], [-37.9, -32.7]].map((p) => [...geo(p), TOP]), TRIM);
  for (const [e, k] of [[-37.9, -1], [-30.1, 1]]) {
    // Volée du palier à la terrasse, puis de la cour au palier.
    const [near, end] = [e, e + k * 5];
    const n = (x) => -30.2 - (x + 34) * 0.045;
    const [lip, landing] = [(x) => geo([x, n(x)]), (x) => geo([x, n(x) - 2.6])];
    const outer = k < 0 ? face(lip(near), lip(end)) : face(lip(end), lip(near));
    const drop = (s) => 35.95 + 2.5 * (k < 0 ? 1 - s / outer.length : s / outer.length);
    facade(rock, outer, 30, drop, STONE);
    ribbon(rock, outer, [[0, drop(0)], [outer.length, drop(outer.length)]], 0.22, 0.12, WEATHERED);
    range(12).forEach((i) => {
      const [p, q] = [i, i + 1].map((j) => near + ((end - near) * j) / 12);
      sheet(rock, [lip(p), lip(q), landing(q), landing(p)].map((x) => [...x, TOP - (i + 1) * 0.21]), i % 2 ? TRIM : STONE);
    });
    const [x0, x1] = [Math.min(end, end + k * 2.5), Math.max(end, end + k * 2.5)];
    prism(rock, [[x0, -32.8], [x1, -32.8], [x1, -30.6], [x0, -30.6]].map(geo), 30, 35, STONE, TRIM);
    range(11).forEach((i) => prism(rock, [[x0 + 0.3, -30.7 + i * 0.4], [x1 - 0.3, -30.7 + i * 0.4], [x1 - 0.3, -30.3 + i * 0.4], [x0 + 0.3, -30.3 + i * 0.4]].map(geo), 31, 34.8 - i * 0.3, i % 2 ? TRIM : STONE));
    for (const x of [x0, x1 - 0.3]) {
      const [p, q] = [geo([x, -30.6]), geo([x + 0.3, -30.6])];
      const [r, t] = [geo([x + 0.3, -26.2]), geo([x, -26.2])];
      const level = [[p, 36], [q, 36], [r, 32.7], [t, 32.7]].map(([spot, h]) => [...spot, h]);
      sheet(rock, level, WEATHERED);
      range(4).forEach((i) => {
        const [f, g] = [level[i], level[(i + 1) % 4]];
        rock.quad(at(f, 30.5), at(g, 30.5), at(g, g[2]), at(f, f[2]), STONE);
      });
    }
  }
}

export function build() {
  const parts = { rock: new Facets({ stone: true, glow: 0.3 }), plain: new Facets(), tile: new Facets({ glow: 0.08 }) };
  glazier = parts;
  towers(parts);
  porch(parts);
  nave(parts);
  transept(parts);
  choir(parts);
  westSide(parts);
  faculty(parts);
  const group = new THREE.Group();
  group.add(...Object.values(parts).map((shape) => shape.mesh()));
  glazier = null;
  return group;
}
