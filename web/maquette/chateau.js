// Château d'eau du Peyrou (1768). Plan et hauteurs mesurés sur le LiDAR HD de l'IGN, détails d'après photos.
// Repère : u vers la statue de Louis XIV, v à gauche de u, h altitude ; tout en mètres.
// Le pavillon est un hexagone ; une face sur deux porte un portique de quatre colonnes en saillie.
import * as THREE from '../vendor/three/three.module.min.js';
import { Facets } from './monuments.js';

const STONE = '#eee0be';
const SHADE = '#e2d2ab';
const CARVED = '#f1e4c6';
const OLD = '#d6ccb4'; // terrasse et murs, plus gris que le pavillon
const COPING = '#e0d8c3';
const STEP = '#e6dfcd';
const ROOF = ['#c4b0a8', '#b9a49d'];
const IRON = '#3b4147';
const WATER = '#7e8a74';
const ROCK = ['#a89e88', '#968d79', '#b8ae98'];
const BUSH = ['#6b7754', '#5f6d4b', '#7a8461'];

const WALL = 6.45; // du centre au nu extérieur des murs
const INNER = 5.15; // du centre au nu intérieur
const COLUMN_LINE = 7.6;
const COLUMNS = [-3.78, -2.24, 2.24, 3.78];
const PORTICO = 4.2; // demi-largeur de l'entablement du portique
const FRONT = 8; // du centre à la frise du portique
const GROUND = 48.4;
const TERRACE = 58.12;
const SILL = 57.6; // seuil des arcades côté bassin
const FOOT = 58.4; // pied des colonnes
const ARCH = { half: 1.43, spring: 63.65 };
const CAPITAL = 67.55;
const CORNICE = 68.7; // dessous de l'entablement
const ROOF_EDGE = 71.7;
const LANDING = 54.68;
const POOL = 54.25;
const RIM = 54.6;

const at = ([u, v], h) => [u, h, -v];
const mix = (a, b, t) => a.map((x, i) => x + (b[i] - x) * t);
const far = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const polar = (angle, radius, [cu, cv] = [0, 0]) => [cu + radius * Math.cos(angle), cv + radius * Math.sin(angle)];
const rad = THREE.MathUtils.degToRad;
/** Hasard reproductible, de 0 à 1. */
const chance = (n) => ((Math.sin(n * 127.1) * 43758.5453) % 1 + 1) % 1;

/** Mur vertical ; il tourne le dos à `behind` (sinon, il regarde à droite de a vers b). L'ombre portée dépend de ce sens. */
function wall(shape, a, b, low, high, color, behind) {
  if (behind && (b[1] - a[1]) * (a[0] - behind[0]) < (b[0] - a[0]) * (a[1] - behind[1])) [a, b] = [b, a];
  shape.quad(at(a, low), at(b, low), at(b, high), at(a, high), color);
}

/** Dalle à quatre coins, vue du dessus. */
function slab(shape, ring, h, color) {
  const [a, , c] = ring;
  const area = ring.reduce((sum, p, i) => sum + (p[0] - a[0]) * (ring[(i + 1) % 4][1] - a[1]) - (ring[(i + 1) % 4][0] - a[0]) * (p[1] - a[1]), 0);
  shape.quad(...(area < 0 ? [a, ring[3], c, ring[1]] : ring).map((p) => at(p, h)), color);
}

/** Repère d'une face : t le long du mur, p distance au centre. */
const face = (index) => {
  const angle = rad(index * 60);
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  return { portico: index % 2 !== 0, terrace: index > 1 && index < 5, on: (t, p) => [p * c - t * s, p * s + t * c] };
};
const FACES = [0, 1, 2, 3, 4, 5].map(face);

/** Bloc droit posé dans le repère d'une face. */
function block(shape, { on }, [t0, t1], [p0, p1], [low, high], color) {
  const ring = [on(t0, p1), on(t1, p1), on(t1, p0), on(t0, p0)];
  ring.forEach((p, i) => wall(shape, p, ring[(i + 1) % 4], low, high, color));
  shape.quad(...ring.map((p) => at(p, high)), color);
  shape.quad(...ring.map((p) => at(p, low)).reverse(), color);
}

/** Volume de révolution ; `profile` : [rayon, altitude]. `flutes` creuse un côté sur deux. */
function lathe(shape, centre, profile, sides, color, flutes = 0) {
  const spot = (i, [r, h]) => at(polar((i * 2 * Math.PI) / sides, r * (i % 2 ? 1 - flutes : 1), centre), h);
  for (let k = 0; k + 1 < profile.length; k += 1) {
    for (let i = 0; i < sides; i += 1) shape.quad(spot(i, profile[k]), spot(i + 1, profile[k]), spot(i + 1, profile[k + 1]), spot(i, profile[k + 1]), color);
  }
}

/** Colonne corinthienne : socle, base, fût cannelé et galbé, corbeille à deux rangs de feuilles, tailloir. */
function column(shape, side, t, p, foot, { sides = 40, flutes = 0.09 } = {}) {
  const centre = side.on(t, p);
  block(shape, side, [t - 0.68, t + 0.68], [p - 0.68, p + 0.68], [foot - 0.02, foot + 0.2], STONE);
  lathe(shape, centre, [[0.67, foot + 0.2], [0.67, foot + 0.34], [0.55, foot + 0.42], [0.62, foot + 0.5], [0.52, foot + 0.6]], 16, STONE);
  lathe(shape, centre, [[0.51, foot + 0.6], [0.505, foot + 3.6], [0.48, foot + 6.2], [0.43, CAPITAL - 0.08]], sides, STONE, flutes);
  lathe(shape, centre, [[0.49, CAPITAL - 0.08], [0.49, CAPITAL + 0.02], [0.41, CAPITAL + 0.04], [0.43, CAPITAL + 0.6], [0.56, CORNICE - 0.18]], 12, SHADE);
  for (const [low, tall, reach, turn] of [[CAPITAL, 0.42, 0.64, 0], [CAPITAL + 0.3, 0.45, 0.7, 0.5]]) {
    for (let i = 0; i < 8; i += 1) {
      const angle = ((i + turn) * Math.PI) / 4;
      const leaf = (r, spread, h) => at(polar(angle + spread, r, centre), h);
      shape.quad(leaf(0.44, -0.34, low), leaf(0.44, 0.34, low), leaf(0.53, 0.3, low + tall * 0.75), leaf(0.53, -0.3, low + tall * 0.75), CARVED);
      shape.quad(leaf(0.53, -0.3, low + tall * 0.75), leaf(0.53, 0.3, low + tall * 0.75), leaf(reach, 0.12, low + tall), leaf(reach, -0.12, low + tall), CARVED);
      shape.quad(leaf(reach, -0.12, low + tall), leaf(reach, 0.12, low + tall), leaf(reach + 0.02, 0.08, low + tall * 0.72), leaf(reach + 0.02, -0.08, low + tall * 0.72), CARVED);
    }
  }
  for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { // volutes d'angle
    shape.beam(at(side.on(t + i * 0.36, p + j * 0.36), CORNICE - 0.5), at(side.on(t + i * 0.56, p + j * 0.56), CORNICE - 0.2), 0.16, 0.2, CARVED);
  }
  // Tailloir aux côtés creusés.
  const top = [[1, 1], [0, 0.8], [-1, 1], [-0.8, 0], [-1, -1], [0, -0.8], [1, -1], [0.8, 0]].map(([i, j]) => side.on(t + i * 0.63, p + j * 0.63));
  top.forEach((a, i) => {
    const b = top[(i + 1) % 8];
    wall(shape, a, b, CORNICE - 0.18, CORNICE, STONE);
    shape.quad(at(a, CORNICE - 0.18), at(b, CORNICE - 0.18), at(centre, CORNICE - 0.18), at(centre, CORNICE - 0.18), SHADE);
  });
}

/** Points de l'arc, de gauche à droite : [t, altitude]. */
const bow = (radius, steps) => Array.from({ length: steps + 1 }, (_, i) => {
  const angle = Math.PI * (1 - i / steps);
  return [radius * Math.cos(angle), ARCH.spring + radius * Math.sin(angle)];
});

/** Mur percé d'une arcade, dans le plan p. */
function pierced(shape, { on }, half, p, sill, top) {
  const { spring, half: gap } = ARCH;
  const out = p > INNER ? 1 : -1; // le mur intérieur regarde le centre
  const behind = on(0, p - out);
  for (const s of [-1, 1]) wall(shape, on(s * half, p), on(s * gap, p), out > 0 ? 53 : sill, top, STONE, behind);
  wall(shape, on(-gap, p), on(gap, p), 53, sill, STONE, behind);
  const arc = bow(gap, 20);
  for (let i = 0; i < 20; i += 1) {
    const [[a, ha], [b, hb]] = [arc[i], arc[i + 1]];
    const panel = [at(on(a, p), ha), at(on(b, p), hb), at(on(b, p), top), at(on(a, p), top)];
    shape.quad(...(out > 0 ? panel : panel.reverse()), STONE);
  }
  // Archivolte et imposte.
  const [near, wide] = [bow(gap, 20), bow(gap + 0.42, 20)];
  for (let i = 0; i < 20; i += 1) {
    const q = ([t, h], d) => at(on(t, p + out * d), h);
    shape.quad(q(near[i], 0.1), q(near[i + 1], 0.1), q(wide[i + 1], 0.14), q(wide[i], 0.14), CARVED);
    shape.quad(q(wide[i], 0.14), q(wide[i + 1], 0.14), q(wide[i + 1], 0), q(wide[i], 0), CARVED);
    shape.quad(q(near[i], 0.1), q(near[i + 1], 0.1), q(near[i + 1], 0), q(near[i], 0), CARVED);
  }
  const edges = [p, p + out * 0.1].sort((x, y) => x - y);
  const lip = [p, p + out * 0.18].sort((x, y) => x - y);
  for (const s of [-1, 1]) {
    const span = (from) => [s * from, s * half].sort((x, y) => x - y);
    block(shape, { on }, span(gap - 0.06), edges, [spring - 0.42, spring - 0.16], CARVED);
    block(shape, { on }, span(gap - 0.1), lip, [spring - 0.16, spring], CARVED);
  }
}

/** Trait de relief sur une façade : boudin de points [t, saillie, altitude]. */
function relief(shape, { on }, points, thick) {
  for (let i = 0; i + 1 < points.length; i += 1) {
    const [a, b] = [points[i], points[i + 1]].map(([t, d, h]) => at(on(t, WALL + d), h));
    const size = Array.isArray(thick) ? thick[i] : thick;
    shape.beam(a, b, size, size, CARVED);
  }
}

/** Bosse sculptée simplifiée. */
function boss(shape, { on }, [t, h], [wide, tall, deep]) {
  const spot = (i, j) => {
    const [a, b] = [(i * Math.PI) / 4, (j * Math.PI) / 6];
    return at(on(t + wide * Math.sin(b) * Math.cos(a), WALL + deep * Math.cos(b)), h + tall * Math.sin(b) * Math.sin(a));
  };
  for (let j = 0; j < 3; j += 1) for (let i = 0; i < 8; i += 1) shape.quad(spot(i, j), spot(i, j + 1), spot(i + 1, j + 1), spot(i + 1, j), CARVED);
}

function carvings(shape, side) {
  // Mascaron à la clef.
  boss(shape, side, [0, 65.5], [0.3, 0.46, 0.5]);
  for (const s of [-1, 1]) relief(shape, side, [[s * 0.2, 0.1, 65.65], [s * 0.6, 0.12, 65.75], [s * 0.85, 0.08, 65.5]], [0.3, 0.18]);
  if (side.portico) { // coquille au-dessus d'une table
    for (let i = 0; i <= 8; i += 1) {
      const angle = rad(20 + i * 17.5);
      relief(shape, side, [[0, 0.12, 67.45], [0.95 * Math.cos(angle), 0.3, 67.5 + 0.85 * Math.sin(angle)]], 0.2);
    }
    for (const s of [-1, 1]) relief(shape, side, [[s * 0.3, 0.1, 67.4], [s * 1, 0.14, 67.45], [s * 1.45, 0.1, 67.95]], [0.26, 0.16]);
    for (const h of [66.15, 67.2]) block(shape, side, [-1.75, 1.75], [WALL, WALL + 0.08], [h, h + 0.1], CARVED);
    return;
  }
  // Table au-dessus de l'arc, guirlande en deux festons et chutes de feuillage.
  block(shape, side, [-1.95, 1.95], [WALL, WALL + 0.1], [66.15, 66.27], CARVED);
  for (const s of [-1, 1]) {
    block(shape, side, [s * 1.9 - 0.05, s * 1.9 + 0.05], [WALL, WALL + 0.08], [ARCH.spring + 0.02, 66.15], CARVED);
    for (let i = 0; i <= 8; i += 1) {
      const full = Math.sin((i * Math.PI) / 8);
      boss(shape, side, [s * (0.2 + i * 0.31), 68.4 - 0.85 * full ** 0.8], [0.34, 0.14 + 0.12 * full, 0.2 + 0.1 * full]);
    }
    for (let i = 0; i < 6; i += 1) boss(shape, side, [s * 3.2, 68.35 - i * 0.55], [[0.14, 0.2, 0.24, 0.24, 0.2, 0.13][i], 0.36, 0.2]);
  }
  boss(shape, side, [0, 68.3], [0.34, 0.28, 0.24]);
}

/** Garde-corps ou grille en fer entre deux points [u, v, altitude du pied]. */
function railing(shape, a, b, tall) {
  const [low, high] = [0.12, tall - 0.1].map((k) => [a, b].map(([u, v, h]) => at([u, v], h + k)));
  shape.beam(...low, 0.05, 0.05, IRON);
  shape.beam(...high, 0.06, 0.06, IRON);
  const [du, dv] = [(b[0] - a[0]) / far(a, b), (b[1] - a[1]) / far(a, b)].map((d) => d * 0.017);
  const bars = Math.max(1, Math.round(far(a, b) / 0.16));
  for (let i = 0; i <= bars; i += 1) {
    const [u, v, h] = mix(a, b, i / bars);
    wall(shape, [u - du, v - dv], [u + du, v + dv], h, h + tall, IRON);
  }
}

/** Contour en étoile du pavillon : porticos en saillie, écarté de d. */
function star(d) {
  const [half, front] = [PORTICO + d, FRONT + d];
  const root = 2 * (WALL + 0.05 + d - half * Math.sin(Math.PI / 3));
  return FACES.filter((side) => side.portico).flatMap(({ on }) => [on(-half, root), on(-half, front), on(half, front), on(half, root)]);
}

function entablature(shape) {
  const profile = [[0, CORNICE], [0, 68.98], [0.05, 69], [0.05, 69.3], [0.16, 69.38], [0.16, 69.46], [0, 69.48], [0, 69.96], [0.1, 70],
    [0.1, 70.22], [0.24, 70.26], [0.55, 70.32], [0.55, 70.56], [0.68, 70.8], [0.68, 70.88], [0, 70.98], [0, ROOF_EDGE - 0.14], [0.06, ROOF_EDGE - 0.12], [0.06, ROOF_EDGE]];
  const rings = profile.map(([d, h]) => star(d).map((p) => at(p, h)));
  for (let k = 0; k + 1 < rings.length; k += 1) {
    rings[k].forEach((p, i) => {
      const next = (i + 1) % rings[k].length;
      shape.quad(p, rings[k][next], rings[k + 1][next], rings[k + 1][i], STONE);
    });
  }
  const [face_, tip] = [star(0.1), star(0.21)];
  face_.forEach((a, i) => { // denticules
    const [b, c, d] = [face_[(i + 1) % 12], tip[i], tip[(i + 1) % 12]];
    const count = Math.round(far(a, b) / 0.27);
    for (let k = 0; k < count; k += 1) {
      const [s, e] = [(k + 0.22) / count, (k + 0.78) / count];
      const [p, q, r, t] = [mix(a, b, s), mix(a, b, e), mix(c, d, s), mix(c, d, e)];
      wall(shape, r, t, 70.03, 70.2, CARVED);
      wall(shape, p, r, 70.03, 70.2, CARVED);
      wall(shape, t, q, 70.03, 70.2, CARVED);
      shape.quad(at(p, 70.03), at(q, 70.03), at(t, 70.03), at(r, 70.03), CARVED);
    }
  });
  for (const { portico, on } of FACES) { // plafond des portiques
    if (portico) shape.quad(...[[-PORTICO, 5.6], [PORTICO, 5.6], [PORTICO, FRONT], [-PORTICO, FRONT]].map(([t, p]) => at(on(t, p), CORNICE)), SHADE);
  }
}

/** Couverture de dalles rosées, en pente douce vers un disque central. */
function roof(shape) {
  const edge = star(0.06);
  const rim = edge.flatMap((a, i) => {
    const b = edge[(i + 1) % edge.length];
    const parts = Math.max(1, Math.round(far(a, b) / 0.9));
    return Array.from({ length: parts }, (_, k) => mix(a, b, k / parts));
  });
  const rings = [[null, ROOF_EDGE], [5.1, 72.02], [3.8, 72.3], [2.4, 72.45], [2.2, 72.58], [1.1, 72.95], [1, 73.08], [0, 73.12]]
    .map(([r, h]) => rim.map((p) => at(r === null ? p : polar(Math.atan2(p[1], p[0]), r), h)));
  for (let k = 0; k + 1 < rings.length; k += 1) {
    rim.forEach((_, i) => {
      const next = (i + 1) % rim.length;
      shape.quad(rings[k][i], rings[k][next], rings[k + 1][next], rings[k + 1][i], k < 4 ? ROOF[i % 2] : COPING);
    });
  }
}

function pavilion(shape, iron) {
  const corner = Math.tan(Math.PI / 6);
  FACES.forEach((side) => {
    const { on } = side;
    const sill = side.terrace ? TERRACE : SILL;
    pierced(shape, side, WALL * corner, WALL, sill, CORNICE + 0.05);
    pierced(shape, side, INNER * corner, INNER, sill, CAPITAL);
    // Épaisseur de l'arcade.
    const arc = [[-ARCH.half, sill], ...bow(ARCH.half, 20), [ARCH.half, sill], [-ARCH.half, sill]];
    for (let i = 0; i + 1 < arc.length; i += 1) {
      const [[a, ha], [b, hb]] = [arc[i], arc[i + 1]];
      shape.quad(at(on(a, INNER), ha), at(on(b, INNER), hb), at(on(b, WALL), hb), at(on(a, WALL), ha), SHADE);
    }
    carvings(shape, side);
    // Colonnes intérieures, dans les angles.
    column(shape, { on: (t, p) => polar(rad(30) + Math.atan2(...on(0, 1).reverse()), p + t) }, 0, 5.15, TERRACE, { sides: 20, flutes: 0.07 });

    if (side.portico) {
      for (const t of COLUMNS) column(shape, side, t, COLUMN_LINE, FOOT);
      for (const s of [-1, 1]) { // dés sous les colonnes jumelées, puis socle plus large
        const span = (a, b) => [s * a, s * b].sort((x, y) => x - y);
        block(shape, side, span(1.5, 4.55), [5.6, 8.33], [53, FOOT], STONE);
        block(shape, side, span(1.7, 4.75), [5.6, 8.53], [53, SILL - 0.1], STONE);
      }
      block(shape, side, [-1.6, 1.6], [WALL, 8.2], [53, sill], STONE);
      if (!side.terrace) cascade(shape, side);
    } else block(shape, side, [-3.75, 3.75], [WALL - 0.2, WALL + 0.25], [53, side.terrace ? FOOT : SILL], STONE);

    const guard = (t, p, tall) => railing(iron, [...on(-t, p), sill], [...on(t, p), sill], tall);
    if (side.terrace) guard(ARCH.half, 6, 1.9);
    else guard(side.portico ? 1.5 : ARCH.half, side.portico ? 8 : 6.3, 1);
  });
  // Sol, regard du réservoir au centre, corniche ronde et coupole.
  const ring = (r, h, i, n = 36) => at(polar((i * 2 * Math.PI) / n, r), h);
  for (let i = 0; i < 6; i += 1) shape.quad(at([0, 0], TERRACE), at([0, 0], TERRACE), ring(INNER / Math.cos(Math.PI / 6), TERRACE, i + 0.5, 6), ring(INNER / Math.cos(Math.PI / 6), TERRACE, i + 1.5, 6), STEP);
  lathe(shape, [0, 0], [[2.1, TERRACE], [2.1, TERRACE + 0.35], [1.9, TERRACE + 0.4], [0, TERRACE + 0.45]], 32, COPING);
  const dome = Array.from({ length: 9 }, (_, i) => [4.75 * Math.cos((i * Math.PI) / 16), 68.6 + 2.6 * Math.sin((i * Math.PI) / 16)]);
  lathe(shape, [0, 0], [[6, CAPITAL], [4.9, CAPITAL], [4.9, 68.1], [4.5, 68.35], [4.5, 68.55], [4.75, 68.6], ...dome], 36, STONE);
}

/** Tablettes d'où l'eau tombait sur les rochers. */
function cascade(shape, side) {
  block(shape, side, [-2.55, 2.55], [8.2, 9.1], [57.1, 57.5], OLD);
  block(shape, side, [-2.85, 2.85], [8.2, 9.45], [56.55, 56.95], OLD);
  block(shape, side, [-2.6, 2.6], [8.2, 9.15], [56, 56.55], OLD);
}

// Terrasse en hémicycle : arc extérieur, et bord intérieur des escaliers relevé au nord ; le sud est symétrique.
const HUB = [9.4, 0];
const SWEEP = 22.7;
const [ARC_END, ARC_TOP] = [rad(108), rad(141)];
const STAIR_EDGE = [[-1.8, 10.6], [-1.6, 12], [-0.9, 14.1], [0.5, 15.8], [2.7, 17.2], [4.9, 17.9]];
const RISERS = 22;
const flip = ([u, v], s) => [u, v * s];

function along(path, t) {
  const lengths = path.slice(1).map((p, i) => far(path[i], p));
  let left = t * lengths.reduce((a, b) => a + b);
  const i = lengths.findIndex((length, k) => k === lengths.length - 1 || (left -= length) < 0);
  return mix(path[i], path[i + 1], Math.min(1, left < 0 ? 1 + left / lengths[i] : left / lengths[i]));
}

/** Balustrade de pierre entre deux points [u, v, altitude du pied]. */
function balustrade(shape, a, b) {
  const raise = (p, h) => at([p[0], p[1]], p[2] + h);
  shape.beam(raise(a, 0.12), raise(b, 0.12), 0.5, 0.36, OLD);
  shape.beam(raise(a, 0.95), raise(b, 0.95), 0.56, 0.2, COPING);
  const count = Math.max(1, Math.round(far(a, b) / 0.4));
  for (let i = 0; i < count; i += 1) {
    const p = mix(a, b, (i + 0.5) / count);
    shape.beam(raise(p, 0.28), raise(p, 0.88), 0.2, 0.2, COPING);
  }
}

function pier(shape, [u, v], low, high, half = 0.42) {
  shape.beam([u, low, -v], [u, high, -v], half * 2, half * 2, OLD);
  shape.beam([u, high, -v], [u, high + 0.16, -v], half * 2 + 0.16, half * 2 + 0.16, COPING);
}

function stairs(shape, iron, s) {
  const line = (k) => [flip(along(STAIR_EDGE, k), s), flip(polar(ARC_TOP + (ARC_END - ARC_TOP) * k, SWEEP - 0.25, HUB), s)];
  // Léger bombé, comme le relevé : le terrain de la maquette reste sous les marches.
  const level = (k) => TERRACE - (TERRACE - LANDING) * k + 0.1 * Math.sin(Math.PI * k);
  for (let i = 0; i < RISERS; i += 1) {
    const [[a, b], [c, d]] = [line(i / RISERS), line((i + 1) / RISERS)];
    const [high, low] = [level(i / RISERS), level((i + 1) / RISERS)];
    wall(shape, a, b, low, high, SHADE, line(-0.1)[1]);
    slab(shape, [a, b, d, c], low, STEP);
    wall(shape, a, c, 53, high + 0.16, OLD, b); // mur côté bassin
  }
  for (let i = 0; i < 8; i += 1) {
    const [p, q] = [i / 8, (i + 1) / 8];
    const [[a, b], [c, d]] = [line(p), line(q)];
    shape.beam(at(a, level(p) + 0.12), at(c, level(q) + 0.12), 0.4, 0.3, COPING);
    railing(iron, [...a, level(p) + 0.25], [...c, level(q) + 0.25], 0.95);
    balustrade(shape, [...b, level(p) + 0.1], [...d, level(q) + 0.1]);
  }
  const [head, foot] = [line(0), line(1)];
  pier(shape, head[1], GROUND - 1, TERRACE + 1.35);
  pier(shape, foot[1], 50, LANDING + 1.1);
  pier(shape, foot[0], 53, LANDING + 0.6, 0.35);
  // Palier et ses marches vers l'esplanade.
  const [end, outer] = [7.6, 23.5];
  const heart = [6, s * 20];
  const ring = [foot[0], [end, s * 17.9], [end, s * outer], [foot[1][0], s * outer], foot[1]];
  slab(shape, [ring[0], ring[1], ring[2], ring[4]], LANDING, STEP);
  slab(shape, [ring[2], ring[3], ring[4], ring[4]], LANDING, STEP);
  for (let i = 0; i < 4; i += 1) wall(shape, ring[i], ring[i + 1], i < 2 ? 53 : 49, LANDING, OLD, heart);
  shape.beam(at([end + 0.2, s * 17.9], LANDING - 0.36), at([end + 0.2, s * outer], LANDING - 0.36), 0.4, 0.36, STEP);
  shape.beam(at([end - 1.2, s * 17.8], LANDING + 0.3), at([end + 0.9, s * 17.8], LANDING + 0.3), 0.8, 0.7, COPING);
  // Mur de rocaille entre l'escalier et le pavillon.
  wall(shape, head[0], [-0.4, s * 8.7], 53, TERRACE + 0.05, OLD, [-5, s * 10]);
  railing(iron, [...head[0], TERRACE], [-0.6, s * 8.9, TERRACE], 1);
}

const BAYS = 10;
const GATE = 1.45; // demi-passage vers la galerie de l'aqueduc

function terrace(shape, iron) {
  const top = (angle, out = 0) => polar(angle, SWEEP + out, HUB);
  const swept = 2 * (Math.PI - ARC_TOP);
  const inner = [[-1.8, 10.6], [-1.2, 6.8], [-5.8, 3.3], [-5.8, -3.3], [-1.2, -6.8], [-1.8, -10.6]];
  const steps = BAYS * 4;
  for (let i = 0; i < steps; i += 1) {
    const [p, q] = [i / steps, (i + 1) / steps];
    slab(shape, [top(ARC_TOP + swept * p), top(ARC_TOP + swept * q), along(inner, q), along(inner, p)], TERRACE, STEP);
  }
  // Grand mur : soubassement, tables encadrées, chaînes et cordon ; il s'abaisse le long des escaliers.
  const crest = (angle) => {
    const k = (ARC_TOP - (angle > Math.PI ? 2 * Math.PI - angle : angle)) / (ARC_TOP - ARC_END);
    return TERRACE - Math.max(0, k) * (TERRACE - LANDING);
  };
  const total = 2 * (Math.PI - ARC_END);
  const bays = Math.round((total / swept) * BAYS / 2) * 2;
  for (let i = 0; i < bays; i += 1) {
    const [from, to] = [0, 1].map((k) => ARC_END + ((i + k) * total) / bays);
    const cut = (k) => from + (to - from) * k;
    for (let k = 0; k < 4; k += 1) {
      const [a, b] = [cut(k / 4), cut((k + 1) / 4)];
      const [ha, hb] = [crest(a), crest(b)];
      const strip = (d0, h0, d1, h1, d2, h2, d3, h3, color) => shape.quad(at(top(a, d0), h0), at(top(b, d1), h1), at(top(b, d2), h2), at(top(a, d3), h3), color);
      strip(0, GROUND - 1, 0, GROUND - 1, 0, hb, 0, ha, OLD);
      strip(0.18, GROUND - 1, 0.18, GROUND - 1, 0.18, 50.4, 0.18, 50.4, OLD);
      strip(0.18, 50.4, 0.18, 50.4, 0, 50.5, 0, 50.5, COPING);
      shape.beam(at(top(a, 0.05), ha - 0.12), at(top(b, 0.05), hb - 0.12), 0.35, 0.28, COPING);
    }
    const bar = (k0, h0, k1, h1, wide) => shape.beam(at(top(cut(k0), 0.03), h0), at(top(cut(k1), 0.03), h1), 0.14, wide, COPING);
    const lid = Math.min(crest(from), crest(to)) - 0.7;
    pilaster(shape, top(from, 0.02), from, crest(from) - 0.25);
    if (lid < TERRACE - 1) continue;
    for (const [low, high] of [[51.2, lid - 1.75], [lid - 1.35, lid]]) {
      for (const h of [low, high]) { bar(0.2, h, 0.5, h, 0.12); bar(0.5, h, 0.8, h, 0.12); }
      for (const k of [0.2, 0.8]) shape.beam(at(top(cut(k), 0.03), low), at(top(cut(k), 0.03), high), 0.12, 0.14, COPING);
    }
    for (let k = 0; k < 4; k += 1) { // feston dans la table haute
      const sag = (j) => lid - 0.3 - 0.45 * Math.sin((j * Math.PI) / 4);
      bar(0.3 + k * 0.1, sag(k), 0.4 + k * 0.1, sag(k + 1), 0.22);
    }
  }
  // Parapet plein, ouvert sur l'aqueduc.
  const door = Math.asin(GATE / SWEEP);
  for (const [from, to] of [[ARC_TOP, Math.PI - door], [Math.PI + door, 2 * Math.PI - ARC_TOP]]) {
    for (let i = 0; i < 14; i += 1) {
      const [a, b] = [i, i + 1].map((k) => top(from + ((to - from) * k) / 14, -0.25));
      shape.beam(at(a, TERRACE + 0.38), at(b, TERRACE + 0.38), 0.45, 0.8, OLD);
      shape.beam(at(a, TERRACE + 0.86), at(b, TERRACE + 0.86), 0.6, 0.18, COPING);
    }
  }
  for (const s of [-1, 1]) pier(shape, [top(Math.PI)[0] + 0.3, s * (GATE + 0.3)], TERRACE - 0.5, TERRACE + 1.2, 0.32);
  railing(iron, [-13, -GATE, TERRACE], [-13, GATE, TERRACE], 2);
}

function pilaster(shape, spot, angle, high) {
  const side = [-Math.sin(angle) * 0.4, Math.cos(angle) * 0.4];
  const [a, b] = [-1, 1].map((s) => [spot[0] + side[0] * s, spot[1] + side[1] * s]);
  shape.beam(at(mix(a, b, 0.5), GROUND - 1), at(mix(a, b, 0.5), high), 0.7, 0.3, OLD);
}

/** Nappe d'eau et margelle ; le contour suit la photo aérienne redressée. */
function pool(shape, soft) {
  const [west, east, bulge, side, notch] = [7.9, 29.2, 30, 21.6, 17];
  const water = (...ring) => slab(soft, ring, POOL, WATER);
  water([west, -side], [east, -side], [east, side], [west, side]);
  water([east, -notch], [bulge, -notch + 1], [bulge, notch - 1], [east, notch]);
  for (const s of [-1, 1]) {
    for (let i = 0; i + 1 < STAIR_EDGE.length; i += 1) {
      const [a, b] = [STAIR_EDGE[i], STAIR_EDGE[i + 1]];
      water(flip(a, s), flip(b, s), [west, s * b[1]], [west, s * a[1]]);
    }
    water([-0.6, s * 8.5], flip(STAIR_EDGE[0], s), [west, s * 12], [west, s * 8.5]);
    water([4.9, s * 17.9], [west, s * 17.9], [west, s * 17.8], [4.9, s * 17.8]);
  }
  water([west, -8.5], [west + 0.1, -8.5], [west + 0.1, 8.5], [west, 8.5]);
  const rim = [[west + 0.4, side], [east, side], [east, notch], [bulge, notch - 1], [bulge, 1 - notch], [east, -notch], [east, -side], [west + 0.4, -side]];
  for (let i = 0; i + 1 < rim.length; i += 1) shape.beam(at(rim[i], RIM - 0.4), at(rim[i + 1], RIM - 0.4), 0.55, 0.8, COPING);
}

// Pied des rochers, relevé sur la photo aérienne : [angle en degrés, distance au centre].
const SHORE = [[-88, 11.4], [-72, 12.5], [-55, 13], [-38, 13.2], [-20, 13.9], [0, 13.8], [16, 13.3], [32, 12.9], [48, 12], [62, 12.3], [76, 11.8], [88, 10.6]];

/** Rochers irréguliers au pied du pavillon, piqués de buissons. */
function rocks(soft) {
  const [columns, rows] = [64, 8];
  const spot = (i, j) => {
    const degrees = -88 + (176 * i) / columns;
    const k = SHORE.findIndex(([a]) => a >= degrees - 1e-6) || 1;
    const [[a, ra], [b, rb]] = [SHORE[k - 1], SHORE[k]];
    const reach = ra + ((rb - ra) * (degrees - a)) / (b - a);
    const t = j / rows;
    const bump = chance(i * 13 + j * 71) - 0.5;
    const height = j === rows ? 53.6 : 54.75 + 1.75 * (1 - t) ** 0.7 + bump * 0.95 + 0.4 * Math.sin(i * 0.8);
    return at(polar(rad(degrees), 6.8 + (reach - 6.8) * Math.min(1, t * 1.14) + bump * 0.35), height);
  };
  for (let i = 0; i < columns; i += 1) {
    for (let j = 0; j < rows; j += 1) soft.quad(spot(i, j), spot(i, j + 1), spot(i + 1, j + 1), spot(i + 1, j), ROCK[Math.floor(chance(i * 7 + j * 3) * 3)]);
  }
  for (let n = 0; n < 26; n += 1) {
    const place = polar(rad(-80 + 6.4 * n + 5 * chance(n + 20)), 9.6 + 2.4 * chance(n));
    bush(soft, place, 55.3 + 0.5 * chance(n + 50), 0.4 + 0.85 * chance(n + 90) ** 1.5, n);
  }
}

function bush(soft, centre, h, size, seed) {
  const spot = (i, j) => {
    const [a, b] = [((i % 7) * 2 * Math.PI) / 7, (j * Math.PI) / 5];
    const r = size * (0.8 + 0.4 * chance(seed * 31 + (i % 7) * 5 + j));
    return at(polar(a, r * Math.sin(b), centre), h + r * 0.85 * Math.cos(b));
  };
  for (let i = 0; i < 7; i += 1) for (let j = 0; j < 5; j += 1) soft.quad(spot(i, j), spot(i, j + 1), spot(i + 1, j + 1), spot(i + 1, j), BUSH[(i + j + seed) % 3]);
}

export function build() {
  const stone = new Facets({ stone: true, glow: 0.3 });
  const soft = new Facets(); // eau, rochers, fer et couverture, sans joints de pierre
  pavilion(stone, soft);
  entablature(stone);
  roof(soft);
  terrace(stone, soft);
  for (const s of [-1, 1]) stairs(stone, soft, s);
  pool(stone, soft);
  rocks(soft);
  const group = new THREE.Group();
  group.add(stone.mesh(), soft.mesh());
  return group;
}
