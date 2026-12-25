// Antigone, moitié ouest (Ricardo Bofill) : Échelles de la Ville, place du Nombre d'Or, place du Millénaire.
// Plan et toits mesurés sur le LiDAR HD de l'IGN ; étages, corniches et travées relevés sur photos à 360°.
// Repère : u le long de l'axe d'Antigone (vers le Lez), v vers le nord, h altitude ; origine au centre du Nombre d'Or.
// Une façade se parcourt en laissant l'extérieur à DROITE : s le long du mur, d vers l'extérieur, h altitude.
import * as THREE from '../vendor/three/three.module.min.js';
import { Facets, panel } from './monuments.js';

const STONE = '#eadcbf';
const LIGHT = '#f2e8d2';
const SHADE = '#d6c6a5';
const JOINT = '#bfae8c';
const GLASS = '#3a434c';
const CURTAIN = '#a9a595';
const FRAME = '#ddd6c6';
const GRAVEL = '#c9b99a';
const ZINC = '#7d7e80';
const LEAD = '#7f8c91';
const LEAF = '#74825c';

const FOOT = 16.6; // sous le terrain le plus bas

// Nombre d'Or : quatre absides, centrées à APSE de l'origine.
const APSE = 39;
const WALL = 23.5; // rayon du mur côté place
const SQUARE = 38.6; // murs droits, entre deux absides
const LIP = 5.3; // avancée de la grande corniche
const STEP = Math.PI / 16; // une travée d'abside
const PASSAGE = 33.7; // sous-face du pont ouest
const ROOF = 40.4;

const { cos, sin, PI, hypot } = Math;
const polar = ([u, v], r, a) => [u + r * cos(a), v + r * sin(a)];
const range = (n) => Array.from({ length: n }, (_, i) => i);
const mirror = (points) => points.map(([u, v]) => [u, -v]).reverse();

let stone;
let lamps; // fenêtres éclairées la nuit
let dice; // tirage répétable
const chance = () => {
  dice = (dice * 16807) % 2147483647;
  return dice / 2147483647;
};

function quad(a, b, c, d, color, pattern) {
  stone.quad(a, b, c, d, color, pattern);
  if (c.some((x, i) => x !== d[i])) return;
  // Triangle : la seconde moitié du quadrilatère est vide.
  stone.points.length -= 9;
  stone.colors.length -= 9;
  stone.uvs.length -= 6;
}

/** Facette tournée vers `way` : le biais des ombres suit la normale. */
function toward(way, a, b, c, d, color) {
  const [p, q] = [b, d].map((x) => x.map((y, i) => y - a[i]));
  const normal = [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
  const same = normal[0] * way[0] + normal[1] * way[1] + normal[2] * way[2] >= 0;
  if (same) quad(a, b, c, d, color);
  else quad(a, d, c, b, color);
}
const UP = [0, 1, 0];
const DOWN = [0, -1, 0];

/** Mur droit de a à b : `at(s, d, h)` donne un point du modèle. */
function face(a, b) {
  const length = hypot(b[0] - a[0], b[1] - a[1]);
  const [tu, tv] = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
  return { a, b, length, at: (s, d, h) => [a[0] + tu * s + tv * d, h, -(a[1] + tv * s - tu * d)] };
}

/** Le même mur, avancé de d. */
const shifted = (f, d) => ({ ...f, at: (s, e, h) => f.at(s, d + e, h) });
/** Morceau de mur, de s0 à s1. */
const part = (f, s0, s1) => ({ length: s1 - s0, at: (s, d, h) => f.at(s0 + s, d, h) });

/** Ligne brisée ; `offset(d)` la décale vers l'extérieur, angles compris. */
function track(points, closed = false) {
  const n = points.length;
  const normal = (i) => {
    const [a, b] = [points[(i + n) % n], points[(i + 1 + n) % n]];
    const length = hypot(b[0] - a[0], b[1] - a[1]);
    return [(b[1] - a[1]) / length, -(b[0] - a[0]) / length];
  };
  const offset = (d) => points.map(([u, v], i) => {
    const before = normal(closed || i > 0 ? i - 1 : 0);
    const after = normal(closed || i < n - 1 ? i : n - 2);
    const k = d / (1 + before[0] * after[0] + before[1] * after[1]);
    return [u + (before[0] + after[0]) * k, v + (before[1] + after[1]) * k];
  });
  const faces = (d = 0) => {
    const p = offset(d);
    return range(closed ? n : n - 1).map((i) => face(p[i], p[(i + 1) % n]));
  };
  return { points, closed, offset, faces };
}

/** Moulure : le profil [d, h] glisse le long de la ligne. */
function sweep(line, profile, color = STONE) {
  const rails = profile.map(([d]) => line.offset(d));
  const n = line.points.length;
  for (let i = 0; i < (line.closed ? n : n - 1); i += 1) {
    const j = (i + 1) % n;
    for (let k = 0; k + 1 < profile.length; k += 1) {
      const [p, q, h, g] = [rails[k], rails[k + 1], profile[k][1], profile[k + 1][1]];
      quad([p[i][0], h, -p[i][1]], [p[j][0], h, -p[j][1]], [q[j][0], g, -q[j][1]], [q[i][0], g, -q[i][1]], color);
    }
  }
}

function slab(points, h, color, way = UP) {
  const flat = points.map(([u, v]) => new THREE.Vector2(u, v));
  for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(flat, [])) {
    const [p, q, r] = [a, b, c].map((i) => [points[i][0], h, -points[i][1]]);
    toward(way, p, q, r, r, color);
  }
}

/** Pavé posé sur un mur ; `sides` : dessine aussi le dessus et le dessous. */
function block(f, s0, s1, d0, d1, h0, h1, color = STONE, ends = true) {
  quad(f.at(s0, d1, h0), f.at(s1, d1, h0), f.at(s1, d1, h1), f.at(s0, d1, h1), color);
  quad(f.at(s0, d0, h0), f.at(s0, d1, h0), f.at(s0, d1, h1), f.at(s0, d0, h1), color);
  quad(f.at(s1, d1, h0), f.at(s1, d0, h0), f.at(s1, d0, h1), f.at(s1, d1, h1), color);
  if (!ends) return;
  quad(f.at(s0, d0, h0), f.at(s1, d0, h0), f.at(s1, d1, h0), f.at(s0, d1, h0), color);
  quad(f.at(s0, d1, h1), f.at(s1, d1, h1), f.at(s1, d0, h1), f.at(s0, d0, h1), color);
}

/** Édicule de toit : pavé fermé, d'épaisseur 2 × half autour de f. */
function hut(f, half, h0, h1, color) {
  block(f, 0, f.length, -half, half, h0, h1, color);
  quad(f.at(f.length, -half, h0), f.at(0, -half, h0), f.at(0, -half, h1), f.at(f.length, -half, h1), color);
}

/** Vitrage et ses petits bois ; certains s'allument la nuit. */
function pane(f, s0, s1, d, h0, h1, columns, rows) {
  const lit = chance() < 0.24;
  (lit ? lamps : stone).quad(f.at(s0, d, h0), f.at(s1, d, h0), f.at(s1, d, h1), f.at(s0, d, h1), lit ? CURTAIN : GLASS);
  const e = d + 0.05;
  for (let i = 1; i < columns; i += 1) {
    const s = s0 + ((s1 - s0) * i) / columns;
    quad(f.at(s - 0.045, e, h0), f.at(s + 0.045, e, h0), f.at(s + 0.045, e, h1), f.at(s - 0.045, e, h1), FRAME);
  }
  for (let i = 1; i < rows; i += 1) {
    const h = h0 + ((h1 - h0) * i) / rows;
    quad(f.at(s0, e, h - 0.045), f.at(s1, e, h - 0.045), f.at(s1, e, h + 0.045), f.at(s0, e, h + 0.045), FRAME);
  }
}

/** Percement : { s0, s1, h0, h1, arch, deep, open, columns, rows }. */
function opening(f, { s0, s1, h0, h1, arch = false, deep = 0.35, open = false, columns = 2, rows = 2 }, color) {
  const r = (s1 - s0) / 2;
  const spring = arch ? h1 - r : h1;
  quad(f.at(s0, 0, h0), f.at(s0, -deep, h0), f.at(s0, -deep, spring), f.at(s0, 0, spring), color);
  quad(f.at(s1, -deep, h0), f.at(s1, 0, h0), f.at(s1, 0, spring), f.at(s1, -deep, spring), color);
  quad(f.at(s0, 0, h0), f.at(s1, 0, h0), f.at(s1, -deep, h0), f.at(s0, -deep, h0), SHADE);
  const n = arch ? 5 : 1;
  const edge = arch ? range(n + 1).map((i) => [s0 + r - r * cos((PI * i) / n), spring + r * sin((PI * i) / n)]) : [[s0, h1], [s1, h1]];
  for (let i = 0; i < n; i += 1) {
    const [[s, h], [t, g]] = [edge[i], edge[i + 1]];
    quad(f.at(s, -deep, h), f.at(t, -deep, g), f.at(t, 0, g), f.at(s, 0, h), SHADE);
    if (arch) quad(f.at(s, 0, h), f.at(t, 0, g), f.at(t, 0, h1), f.at(s, 0, h1), color);
  }
  if (!open) pane(f, s0, s1, -deep, h0, h1, columns, rows);
}

/** Fenêtre sans épaisseur, pour les façades secondaires et les fonds de loggia. */
function flatWindow(f, { s0, s1, h0, h1, arch = false, columns = 2, rows = 1 }) {
  const r = arch ? (s1 - s0) / 2 : 0;
  pane(f, s0, s1, 0.06, h0, h1 - r, columns, rows);
  const edge = range(5).map((i) => [s0 + r - r * cos((PI * i) / 4), h1 - r + r * sin((PI * i) / 4)]);
  if (arch) quad(...[4, 3, 1, 0].map((i) => f.at(edge[i][0], 0.06, edge[i][1])).reverse(), GLASS);
  if (arch) quad(...[1, 3, 2, 2].map((i) => f.at(edge[i][0], 0.06, edge[i][1])), GLASS);
}

/** Mur percé, de h0 à h1. */
function wall(f, h0, h1, windows = [], color = STONE) {
  const holes = windows.filter((o) => !o.flat);
  for (const o of windows) if (o.flat) flatWindow(f, o);
  const [s0, s1] = [0, f.length];
  const cuts = [...new Set([s0, s1, ...holes.flatMap((o) => [o.s0, o.s1])])].sort((a, b) => a - b);
  for (let i = 0; i + 1 < cuts.length; i += 1) {
    const [a, b] = [cuts[i], cuts[i + 1]];
    let low = h0;
    const above = holes.filter((o) => o.s0 < b - 1e-6 && o.s1 > a + 1e-6).sort((x, y) => x.h0 - y.h0);
    for (const { h0: start, h1: end } of [...above, { h0: h1, h1 }]) {
      if (start > low + 1e-6) quad(f.at(a, 0, low), f.at(b, 0, low), f.at(b, 0, start), f.at(a, 0, start), color);
      low = end;
    }
  }
  for (const hole of holes) opening(f, hole, color);
}

/** Percement centré en s. */
const hole = (s, wide, h0, h1, more = {}) => ({ s0: s - wide / 2, s1: s + wide / 2, h0, h1, ...more });

function pediment(f, s, h, wide, deep = 0.4) {
  const [l, r, top] = [s - wide / 2, s + wide / 2, h + wide * 0.2];
  quad(f.at(l, 0, h), f.at(r, 0, h), f.at(r, deep, h), f.at(l, deep, h), SHADE);
  quad(f.at(l, deep, h), f.at(r, deep, h), f.at(s, deep, top), f.at(s, deep, top), STONE);
  for (const x of [l, r]) toward(UP, f.at(x, 0, h), f.at(x, deep + 0.08, h), f.at(s, deep + 0.08, top + 0.08), f.at(s, 0, top + 0.08), LIGHT);
}

/** Colonne ou tour ronde, ou sa seule part visible : `turn` radians depuis `from` ; `flutes` : cannelures. */
function column([u, v], r, low, high, { sides = 8, flutes = 0, top = r, color = STONE, cap = false, turn = 2 * PI, from = 0 } = {}) {
  const ring = (radius, h) => range(sides + 1).map((i) => {
    const [x, y] = polar([u, v], radius, from + (turn * i) / sides);
    return [x, h, -y];
  });
  const [a, b] = [ring(r, low), ring(top, high)];
  for (let i = 0; i < sides; i += 1) {
    quad(a[i], a[i + 1], b[i + 1], b[i], color, flutes ? ['ribs', flutes] : undefined);
    if (cap) quad(b[i], b[i + 1], [u, high, -v], [u, high, -v], cap);
  }
}

/** Denticules sous une corniche : face et dessous. */
function dentils(f, h0, h1, deep = 0.22, pitch = 0.95) {
  const n = Math.floor(f.length / pitch);
  const half = pitch * 0.27;
  for (let i = 0; i < n; i += 1) {
    const s = ((i + 0.5) * f.length) / n;
    quad(f.at(s - half, deep, h0), f.at(s + half, deep, h0), f.at(s + half, deep, h1), f.at(s - half, deep, h1), LIGHT);
    quad(f.at(s - half, 0, h0), f.at(s + half, 0, h0), f.at(s + half, deep, h0), f.at(s - half, deep, h0), SHADE);
  }
}

/** Joints creux des murs à bossages, interrompus par les fenêtres. */
function courses(f, h0, h1, holes, pitch = 2.4) {
  for (let h = h0 + pitch; h < h1 - 0.3; h += pitch) {
    let from = 0;
    const cut = holes.filter((o) => !o.flat && o.h0 < h + 0.1 && o.h1 > h - 0.1);
    for (const { s0, s1 } of [...cut, { s0: f.length, s1: 0 }]) {
      if (s0 - from > 0.2) quad(f.at(from, 0.04, h), f.at(s0, 0.04, h), f.at(s0, 0.04, h + 0.07), f.at(from, 0.04, h + 0.07), JOINT);
      from = s1;
    }
  }
}

// ---------------------------------------------------------------- Place du Nombre d'Or

// Étages côté place : [appui, linteau].
const FLOORS = [[24.1, 25.8], [26.75, 28.5], [29.45, 31.2], [32.2, 33.85]];
const FIRST = [[0, 34.25], [0.55, 34.25], [0.6, 34.65], [0.72, 34.65], [0.95, 35.1], [0.95, 35.6], [-1.2, 35.6]];
const SECOND = [[-1.2, 36.9], [0.8, 36.9], [0.85, 37.35], [1.05, 37.4], [1.05, 37.95], [1.4, 37.95], [1.55, 38.3], [1.55, 38.75], [1.3, 38.75], [1.3, 37.9], [-0.5, 37.9]];
const CANOPY = [[1.2, 40.55], [1.2, 41.05], [-2.2, 41.05], [-2.2, ROOF - 0.1]];
// Grande corniche : une coque inclinée, détachée du toit et portée par des poutres.
const SHELL = [[LIP, 41.35], [3, 40.25], [2.6, 39.95], [2.7, 39.55], [3.9, 40.2], [4.3, 40.42], [4.5, 40.68], [4.7, 40.7], [5.12, 40.98], [LIP, 41.35]];
// Pignons des ailes : le mur s'évase en creux jusqu'au bord de la corniche.
const FLARE = [[0.95, 35.6], [1, 36.6], [1.25, 37.6], [1.75, 38.5], [2.5, 39.25], [3.4, 39.85], [4.4, 40.35], [LIP, 41.35]];

/** Pignon d'une façade sur la place, à l'extrémité s. */
function flank(f, s, back) {
  const sheet = (d0, h0, d1, h1) => quad(f.at(s, back, h0), f.at(s, d0, h0), f.at(s, d1, h1), f.at(s, back, h1), STONE);
  sheet(0, FOOT, 0, 34.25);
  sheet(0.75, 34.25, 0.95, 35.6);
  for (let i = 0; i + 1 < FLARE.length; i += 1) sheet(...FLARE[i], ...FLARE[i + 1]);
}

/** Travée côté place : vitrine, quatre étages entre deux pilastres, loggia. */
function squareBay(f, { bridge, narrow }) {
  const middle = f.length / 2;
  if (!bridge) {
    const holes = [hole(middle, narrow ? 1.6 : 2.94, 18.6, 23, { columns: narrow ? 2 : 4, rows: 3, deep: 0.5 })];
    if (narrow) for (const [low, high] of FLOORS) holes.push(hole(middle, 1.25, low, high));
    else {
      for (const [low, high] of FLOORS.slice(0, 3)) {
        holes.push(hole(middle, 2.94, low, high, { columns: 4 }));
        quad(f.at(middle - 0.17, -0.1, low), f.at(middle + 0.17, -0.1, low), f.at(middle + 0.17, -0.1, high), f.at(middle - 0.17, -0.1, high), LIGHT);
      }
      holes.push(hole(middle, 2.94, ...FLOORS[3], { columns: 4 }));
    }
    wall(f, FOOT, 34.25, holes, narrow ? STONE : LIGHT);
    if (narrow) {
      courses(f, 23.9, 33.8, holes);
      for (const h of [26.2, 31.6]) pediment(f, middle, h, 2.2, 0.3);
    } else quad(f.at(0.5, 0.1, 31.5), f.at(f.length - 0.5, 0.1, 31.5), f.at(f.length - 0.5, 0.1, 31.75), f.at(0.5, 0.1, 31.75), LIGHT);
  }
  // Loggia, puis terrasse couverte, en retrait.
  wall(shifted(f, -1.2), 35.6, 36.9, [hole(middle, 2.6, 35.9, 36.75, { columns: 2, flat: true })], SHADE);
  wall(shifted(f, -0.5), 37.9, 40.6, [hole(middle, 2.4, 37.95, 39.9, { columns: 1, flat: true })], STONE);
}

/** Pilastre et trumeaux, au joint de deux travées, de s0 à s1. */
function pilaster(f, s0, s1, bridge) {
  const [l, m] = [s0 > 0.1 ? s0 - 0.2 : s0, s1 < f.length - 0.1 ? s1 + 0.2 : s1];
  if (!bridge) {
    block(f, s0, s1, 0, 0.18, FOOT, 23.75, STONE, false);
        block(f, s0, s1, 0, 0.3, 23.75, 33.75, STONE, false);
    block(f, s0, s1, 0, 0.42, 33.75, 34.25, LIGHT, false);
  }
  block(f, l, m, -1.2, 0.35, 35.6, 36.9, STONE, false);
  block(f, l, m, -0.5, 0.6, 37.9, 40.55, STONE, false);
}

/** Façade continue sur la place. `bays` : options de chaque travée. */
function squareFront(points, bays) {
  const line = track(points);
  sweep(line, FIRST);
  sweep(line, SECOND);
  sweep(line, CANOPY, ZINC);
  sweep(line, SHELL, LIGHT);
  const faces = line.faces();
  const isBridge = (i) => bays[i]?.bridge;
  faces.forEach((f, i) => {
    squareBay(f, bays[i] ?? {});
    const before = faces[i - 1];
    const bent = before && Math.abs((f.b[0] - f.a[0]) * (before.b[0] - before.a[0]) + (f.b[1] - f.a[1]) * (before.b[1] - before.a[1])) < 1;
    pilaster(f, before && !bent ? -0.55 : 0, 0.55, isBridge(i) && isBridge(i - 1));
    if (bent) pilaster(before, before.length - 0.55, before.length);
  });
  pilaster(faces.at(-1), faces.at(-1).length - 0.55, faces.at(-1).length);
  const open = faces.findIndex((_, i) => isBridge(i));
  for (const run of open < 0 ? [points] : [points.slice(0, open + 1), points.slice(open + 2)]) {
    sweep(track(run), [[0, 23.2], [0.22, 23.2], [0.22, 23.75], [0, 23.75]], LIGHT);
  }
  line.faces(1.05).forEach((f) => dentils(f, 37.5, 37.92));
  const [near, far] = [line.offset(1.1), line.offset(2.75)];
  const spot = (rail, i, t) => rail[i].map((x, k) => x + (rail[i + 1][k] - x) * t);
  faces.forEach((f, i) => {
    for (const t of [0.25, 0.75]) {
      const [p, q] = [spot(near, i, t), spot(far, i, t)];
      const b = face(p, q);
      const [h, g, w] = [40.6, 39.75, 0.13];
      for (const d of [-w, w]) toward([d * (q[1] - p[1]), 0, d * (q[0] - p[0])], b.at(0, d, h - 0.2), b.at(b.length, d, g - 0.2), b.at(b.length, d, g + 0.18), b.at(0, d, h + 0.18), STONE);
      toward(UP, b.at(0, -w, h + 0.18), b.at(0, w, h + 0.18), b.at(b.length, w, g + 0.18), b.at(b.length, -w, g + 0.18), STONE);
      toward(DOWN, b.at(0, -w, h - 0.2), b.at(0, w, h - 0.2), b.at(b.length, w, g - 0.2), b.at(b.length, -w, g - 0.2), SHADE);
    }
  });
  flank(faces[0], 0, -2.6);
  flank(faces.at(-1), faces.at(-1).length, -2.6);
}

/** Travées d'une abside, de l'angle a, dans le sens des aiguilles d'une montre. */
const arc = (centre, radius, a, step, n) => range(n + 1).map((i) => polar(centre, radius, a - i * step));
const split = (a, b, n) => range(n + 1).map((i) => [a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n]);

const OUT = 36.9; // bord des blocs saillants
const IN = 33; // fond des redents
const HALF = 6.5; // demi-largeur d'un bloc

/** Bloc saillant d'une abside : pied, deux angles, pied, dans le sens inverse des aiguilles. */
function bastion(centre, angle, from = -HALF, to = HALF) {
  const spot = (r, t) => [centre[0] + r * cos(angle) - t * sin(angle), centre[1] + r * sin(angle) + t * cos(angle)];
  return [spot(IN, from), spot(OUT, from), spot(OUT, to), spot(IN, to)];
}

/** Façade sur rue : murs à bossages, fenêtres à fronton empilées. */
function streetFace(f, { blind = false } = {}) {
  const n = f.length > 11 ? 2 : f.length > 2.2 ? 1 : 0;
  const wide = f.length < 5 ? 1 : 1.35;
  const [holes, tops] = [[], []];
  for (let i = 0; i < n; i += 1) {
    const s = n === 2 ? f.length * (0.24 + 0.52 * i) : f.length / 2;
    for (const [low, high] of [[18.6, 23], [24.2, 26], [27.5, 29.1], [29.7, 31.2], [32.9, 34.5], [35.1, 36.5], [38.2, 39.4]]) holes.push(hole(s, wide, low, high, { flat: true, columns: wide > 1 ? 2 : 1 }));
    tops.push(...[23.35, 26.7, 31.9].map((h) => [s, h]));
  }
  wall(f, FOOT, ROOF, blind ? [] : holes);
  courses(f, 22, 39.8, holes);
  for (const [s, h] of tops) pediment(f, s, h, wide * 1.75, h === 23.35 ? 0.35 : 0.45);
  if (blind) for (const o of holes) quad(f.at(o.s0, 0.06, o.h0), f.at(o.s1, 0.06, o.h0), f.at(o.s1, 0.06, o.h1), f.at(o.s0, 0.06, o.h1), LIGHT);
}

const CROWN = [[0, 39.75], [0.2, 39.8], [0.2, 40.15], [0.4, 40.3], [0.62, 40.75], [0.62, 41.35], [-0.35, 41.35], [-0.35, ROOF - 0.1]];
const PLINTH = [[0.45, FOOT], [0.45, 21.4], [0.38, 21.75], [0.15, 21.95], [0, 22]];

/** Escalier dans une demi-colonne cannelée géante. */
function stairTower(spot, facing) {
  const seen = { sides: 8, turn: 1.3 * PI, from: facing - 0.65 * PI };
  column(spot, 2.35, FOOT, 22, { ...seen, color: LIGHT });
  column(spot, 2.35, 22, 22.3, { ...seen, top: 1.95 });
  column(spot, 1.95, 22.3, 39.6, { ...seen, flutes: 0.29 });
  column(spot, 1.95, 39.6, 41.5, { ...seen, top: 2.35, color: LIGHT, cap: GRAVEL });
}

function goldenSquare() {
  const [north, west, south, east] = [[0, APSE], [-APSE, 0], [0, -APSE], [APSE, 0]];
  const rad = (degrees) => (degrees * PI) / 180;
  const arm = rad(11); // travée des deux ailes est
  const s = SQUARE;

  // Façade sur la place, de l'aile sud-est à l'aile nord-est.
  const line = [
    ...arc(east, WALL, rad(-35), arm, 5),
    ...split([s, -WALL], [s, -s], 3).slice(1), ...split([s, -s], [WALL, -s], 3).slice(1, -1),
    ...arc(south, WALL, 0, STEP, 16),
    ...split([-WALL, -s], [-s, -s], 3).slice(1), ...split([-s, -s], [-s, -WALL], 3).slice(1, -1),
    ...arc(west, WALL, -PI / 2, STEP, 16),
    ...split([-s, WALL], [-s, s], 3).slice(1), ...split([-s, s], [-WALL, s], 3).slice(1, -1),
    ...arc(north, WALL, PI, STEP, 16),
    ...split([WALL, s], [s, s], 3).slice(1), ...split([s, s], [s, WALL], 3).slice(1, -1),
    ...arc(east, WALL, PI / 2, arm, 5),
  ];
  const bays = {};
  const corner = 5 + 6 + 16;
  for (const first of [5, corner, corner + 22, corner + 44]) for (let i = 0; i < 6; i += 1) bays[first + i] = { narrow: true };
  const gate = corner + 6 + 7;
  bays[gate] = { bridge: true };
  bays[gate + 1] = { bridge: true };
  squareFront(line, bays);

  // Façades sur rue. Dans l'ordre inverse des aiguilles, de l'aile nord-est à l'aile sud-est.
  const jamb = [polar(west, WALL, PI - STEP), polar(west, WALL, PI + STEP)];
  const quarter = (centre, angles) => angles.flatMap((a) => bastion(centre, rad(a)));
  const outer = [
    [76.3, 26.1], [66, 26.1], [66, 20.8],
    ...quarter(east, [54]),
    [45.5, IN], [45.5, 38], [48, 38], [48, 48], [38, 48], [38, 45.5], [IN, 45.5],
    ...quarter(north, [36, 72, 108, 144]),
    [-IN, 45.5], [-38, 45.5], [-38, 48], [-48, 48], [-48, 38], [-45.5, 38], [-45.5, IN],
    ...quarter(west, [126]),
    ...bastion(west, rad(162), -HALF, 3).slice(0, 3), [-67.1, 7.3],
  ];
  const northWest = outer.length;
  outer.push([-67.6, 0], ...mirror(outer));
  const across = track(outer);
  outer.slice(0, -1).forEach((a, i) => {
    if (i === northWest - 1 || i === northWest) return; // le passage
    const besidePassage = Math.abs(i - northWest + 0.5) <= 2.5;
    streetFace(face(a, outer[i + 1]), { blind: besidePassage });
  });
  // Pieds des murs : interrompus au passage.
  for (const half of [outer.slice(0, northWest), outer.slice(northWest + 1)]) sweep(track(half), PLINTH, LIGHT);
  sweep(across, CROWN, LIGHT);

  // Passage ouest : piédroits, sous-face et pont courbe.
  const [a, key, b] = outer.slice(northWest - 1, northWest + 2);
  for (const [p, q] of [[a, jamb[0]], [jamb[1], b]]) {
    const f = face(p, q);
    wall(f, FOOT, PASSAGE);
    courses(f, 22, PASSAGE, []);
    sweep(track([p, q]), PLINTH, LIGHT);
  }
  const inner = arc(west, WALL, PI + STEP, STEP, 2);
  slab([...inner, a, key, b], PASSAGE, SHADE, DOWN);
  const deck = track([a, key, b]);
  sweep(deck, [[0, PASSAGE], [0.3, PASSAGE], [0.3, 34.3], [0.5, 34.5], [0.5, 35.1], [0, 35.2], [0, 37.4], [0.25, 37.5], [0.25, 38.4], [0, 38.5], [0, 39.8]], STONE);
  sweep(track(inner), [[0, PASSAGE], [0, 34.25]]);

  // Pavillons au bout des deux ailes.
  for (const side of [1, -1]) {
    const flip = (points) => (side > 0 ? points : mirror(points));
    const front = flip([[66, 12.7], [71.15, 12.7], [76.3, 12.7]]);
    squareFront(front, []);
    const [out, link] = [flip([[76.3, 15.3], [76.3, 26.1]]), flip([[60.6, 15.1], [66, 15.1]])];
    streetFace(face(...out));
    sweep(track(out), PLINTH, LIGHT);
    sweep(track(out), CROWN, LIGHT);
    wall(face(...flip([[66, 20.8], [66, 15.1]])), FOOT, 41.3);
    wall(face(...link), FOOT, 41.3);
    slab(flip([[66, 11.5], [76.3, 11.5], [76.3, 26.1], [66, 26.1]]), ROOF, GRAVEL);
    stairTower([63.2, side * 14.6], (-side * PI) / 2);
  }
  for (const [centre, angles] of [[north, [18, 54, 90, 126, 162]], [south, [198, 234, 270, 306, 342]], [west, [108, 144, 216, 252]], [east, [72, 36, -36, -72]]]) {
    for (const angle of angles) {
      const t = rad(angle);
      stairTower(polar(centre, 32.7, t), t);
      const [p, q] = [polar(centre, 26.6, t), polar(centre, 31, t)];
      const f = face(p, q);
      hut(f, 2.2, ROOF, 41.85, LEAD);
    }
  }
  slab([...outer, ...track(line).offset(1.1)], ROOF, GRAVEL);
}

// ---------------------------------------------------------------- Échelles de la Ville

const LEVELS = [[18.6, 27.4], [29.6, 34.9], [36.7, 41.3]]; // vitrages des trois ordres
const BANDS = [[28.1, 29.1], [35.3, 36.3], [42, 43.4]];

const cornice = (low, high, deep = 0.6) => [[0, low], [0.2, low], [0.2, low + (high - low) * 0.45], [deep, low + (high - low) * 0.6], [deep, high], [0, high]];

/** Demi-colonne engagée dans un mur. */
const half = (f) => ({ sides: 4, turn: PI, from: Math.atan2(f.a[0] - f.b[0], f.b[1] - f.a[1]) - PI / 2 });

/** Aile des Échelles : trois ordres d'arcades et de colonnes. */
function wingFace(f, rich) {
  const n = Math.max(1, Math.round(f.length / 3.75));
  const pitch = f.length / n;
  const front = half(f);
  LEVELS.forEach(([low, high], level) => {
    const [bottom, top] = [level ? BANDS[level - 1][1] : FOOT, BANDS[level][0]];
    const holes = range(n).map((i) => hole((i + 0.5) * pitch, 2.5, low, high, { arch: true, columns: rich ? 3 : 2, rows: rich ? 3 - (level >> 1) : 1, flat: !rich || level === 2 }));
    wall(f, bottom, top, holes);
    if (!rich) return;
    for (let i = 0; i <= n; i += 1) {
      const s = Math.min(f.length - 0.35, Math.max(0.35, i * pitch));
      const [x, , z] = f.at(s, 0.12, 0);
      const base = level ? bottom : 21.6;
      column([x, -z], 0.42, base, top - 0.45, { ...front, top: 0.36 });
      block(f, s - 0.5, s + 0.5, 0, 0.62, top - 0.45, top, LIGHT, false);
      if (!level) block(f, s - 0.55, s + 0.55, 0, 0.65, FOOT, base, LIGHT, false);
    }
  });
}

function wing(points) {
  const line = track(points, true);
  line.faces().forEach((f, i) => wingFace(f, i < 2));
  for (const [low, high] of BANDS) sweep(line, cornice(low, high), LIGHT);
  line.faces(0.2).slice(0, 2).forEach((f) => { for (const [low, high] of BANDS.slice(1)) dentils(f, low + (high - low) * 0.3, low + (high - low) * 0.6, 0.25, 1.3); });
  slab(points, 42.6, GRAVEL);
  sweep(line, [[-0.35, 43.4], [0, 43.4]], LIGHT);
  sweep(line, [[-0.35, 42.6], [-0.35, 43.4]], LIGHT);
}

const bush = (spot, h, r) => {
  column(spot, r * 0.6, h - r * 0.4, h + r * 0.4, { sides: 5, top: r, color: LEAF });
  column(spot, r, h + r * 0.4, h + r * 1.4, { sides: 5, top: r * 0.45, color: LEAF, cap: LEAF });
};

/** Une moitié : deux rampes parallèles, deux terrasses ; `side` vaut 1 au nord, −1 au sud. */
function ramps(side) {
  const at = (u, v, h) => [u, h, -side * v];
  // [mur extérieur, mur du fond, [v, dessus du garde-corps] en bas, en haut, bout, dessous du mur]
  for (const [front, back, [v0, h0], [v1, h1], end, low] of [[-112.2, -117, [10.4, 22.1], [33.2, 29.2], 36.7, FOOT], [-120.4, -125, [9.2, 29.2], [32.6, 36.3], 36.7, 28]]) {
    const slope = (h1 - h0) / (v1 - v0);
    const top = (v) => Math.min(h1, h0 + (v - v0) * slope);
    const cells = split([v0, 0], [v1, 0], 6).map(([v]) => v).concat(end);
    for (let i = 0; i + 1 < cells.length; i += 1) {
      const [p, q] = [cells[i], cells[i + 1]];
      const f = side > 0 ? face([front, p], [front, q]) : face([front, -q], [front, -p]);
      const [l, r] = side > 0 ? [top(p), top(q)] : [top(q), top(p)];
      const middle = (p + q) / 2;
      const crest = top(p) - 2.4;
      const holes = crest - (low === FOOT ? 21 : low) > 1.4 ? [hole(f.length / 2, 2.4, low === FOOT ? 18.6 : low, crest, { arch: true, columns: 2, rows: 2, flat: low !== FOOT })] : [];
      wall(f, low, Math.min(l, r) - 1.6, holes);
      const band = (d, a, b, color) => quad(f.at(0, d, l + a), f.at(f.length, d, r + a), f.at(f.length, d, r + b), f.at(0, d, l + b), color);
      quad(f.at(0, 0, Math.min(l, r) - 1.6), f.at(f.length, 0, Math.min(l, r) - 1.6), f.at(f.length, 0, r), f.at(0, 0, l), STONE);
      band(0.28, -0.75, 0, LIGHT);
      band(0.15, -1.25, -1.05, LIGHT);
      quad(f.at(0, 0, l - 0.75), f.at(f.length, 0, r - 0.75), f.at(f.length, 0.28, r - 0.75), f.at(0, 0.28, l - 0.75), SHADE);
      quad(f.at(0, 0.28, l), f.at(f.length, 0.28, r), f.at(f.length, -0.35, r), f.at(0, -0.35, l), LIGHT);
      quad(f.at(f.length, -0.35, r - 1.1), f.at(0, -0.35, l - 1.1), f.at(0, -0.35, l), f.at(f.length, -0.35, r), STONE);
      // Marches, simplifiées en quatre degrés par travée.
      const steps = top(q) > top(p) ? 4 : 1;
      for (let k = 0; k < steps; k += 1) {
        const [y0, y1] = [p + ((q - p) * k) / steps, p + ((q - p) * (k + 1)) / steps];
        const [g0, g1] = [top(y0) - 1.05, top(y1) - 1.05];
        toward([0, 0, side], at(front, y0, g0), at(back, y0, g0), at(back, y0, g1), at(front, y0, g1), SHADE);
        toward(UP, at(front, y0, g1), at(back, y0, g1), at(back, y1, g1), at(front, y1, g1), LIGHT);
      }
      bush([front - 0.7, side * middle], top(middle) - 0.1, 0.75 + 0.5 * chance());
    }
  }
  // Murs des terrasses : la médiathèque en bas, une rangée de baies au-dessus, la galerie en haut.
  const inward = (u, a, b) => (side > 0 ? face([u, a], [u, b]) : face([u, -b], [u, -a]));
  const library = inward(-117, 7, 36.7);
  wall(library, FOOT, 27.4, range(7).map((i) => hole((i + 0.5) * (library.length / 7), 2.7, 18.6, 26.6, { columns: 3, rows: 3 })), LIGHT);
  const upper = inward(-125, 7, 36.7);
  wall(upper, 28, 34.6, range(7).map((i) => hole((i + 0.5) * (upper.length / 7), 2.6, 29, 33.8, { columns: 3, rows: 2 })), LIGHT);
  for (const [f, low, high, u, back] of [[library, 27.4, 29.15, -117, -125], [upper, 34.6, 36.3, -125, -129.2]]) {
    const line = track([f.a, f.b]);
    sweep(line, [[0, low], [0.2, low], [0.2, low + 0.8], [0.6, low + 1.05], [0.6, high], [0, high], [0, high - 1]], LIGHT);
    dentils(shifted(f, 0.2), low + 0.6, low + 0.95, 0.25, 1.2);
    toward(UP, at(u, 7, high - 1), at(u, 36.7, high - 1), at(back, 36.7, high - 1), at(back, 7, high - 1), GRAVEL);
    for (let i = 0; i < 6; i += 1) bush([u - 0.6, side * (9 + i * 4.6 + chance() * 2)], high - 0.2, 0.6 + 0.5 * chance());
  }
}

/** Porte centrale : quatre piliers, grande verrière et fronton brisé. */
function gateway() {
  const [front, reach] = [-114.8, 6.9];
  const f = face([front, -reach], [front, reach]);
  const middle = reach;
  wall(f, FOOT, 35.6, [hole(middle, 5.6, 18.6, 34.2, { columns: 4, rows: 7, deep: 1.6 })]);
  courses(f, 21, 35, [hole(middle, 8.6, FOOT, 40)]);
  for (const s of [1.2, 3.35, 2 * reach - 3.35, 2 * reach - 1.2]) {
    block(f, s - 0.75, s + 0.75, 0, 0.45, FOOT, 33.9, LIGHT, false);
    block(f, s - 0.95, s + 0.95, 0, 0.65, 33.9, 34.6, LIGHT);
    block(f, s - 0.9, s + 0.9, 0, 0.6, FOOT, 21.6, LIGHT);
  }
  const box = [[-123.5, -reach], [front, -reach], [front, reach], [-123.5, reach]];
  const line = track(box);
  sweep(line, [[0, 34.6], [0.35, 34.7], [0.35, 36], [0.8, 36.3], [0.8, 36.9], [0, 37], [0, 37.7]], LIGHT);
  line.faces(0.35).forEach((g) => dentils(g, 35.9, 36.3, 0.25, 0.9));
  const flanks = line.faces();
  for (const g of [flanks[0], flanks[2]]) wall(g, FOOT, 34.6, [2.4, 6.2].map((s) => hole(s, 2.5, 29.4, 33.8, { columns: 3, rows: 3 })));
  slab(box, 37.5, GRAVEL);
  // Fronton brisé : deux coins qui se font face, ouverts au milieu.
  for (const way of [1, -1]) {
    const y = (s) => reach + way * s;
    const slice = (d) => [f.at(y(reach + 0.8), d, 36.9), f.at(y(2.4), d, 36.9), f.at(y(2), d, 39.4), f.at(y(reach + 0.8), d, 37.1)];
    const [fore, rear] = [slice(0.8), slice(-1.6)];
    quad(...fore, LIGHT);
    quad(...rear, LIGHT);
    for (let i = 0; i < 4; i += 1) quad(fore[i], fore[(i + 1) % 4], rear[(i + 1) % 4], rear[i], i === 2 ? STONE : LIGHT);
  }
  const sign = panel(['LES ÉCHELLES DE LA VILLE'], 10.5, 0.95, { ground: STONE, ink: '#8f7447' });
  sign.position.set(front + 0.38, 35.3, 0);
  sign.rotation.y = PI / 2;
  return sign;
}

function cityStairs() {
  // Les deux premiers côtés donnent sur la place.
  wing([[-135.6, 36.7], [-91.6, 36.7], [-91.6, 54.3], [-134.6, 54.3]]);
  wing([[-91.6, -53.8], [-91.6, -36.7], [-131.3, -36.7], [-131.3, -53.8]]);
  const gallery = track([[-129.2, -36.7], [-129.2, 36.7]]);
  const [f] = gallery.faces();
  const n = 18;
  const pitch = f.length / n;
  wall(f, 35, 41.9, range(n).map((i) => hole((i + 0.5) * pitch, 2.3, 36.6, 40.6, { arch: true, columns: 2, rows: 2, flat: true })));
  for (let i = 1; i < n; i += 1) {
    const [x, , z] = f.at(i * pitch, 0.3, 0);
    column([x, -z], 0.45, 35.3, 41.2, { ...half(f), top: 0.38 });
    block(f, i * pitch - 0.55, i * pitch + 0.55, 0, 0.8, 41.2, 41.9, LIGHT);
  }
  sweep(gallery, cornice(41.9, 43.4, 0.9), LIGHT);
  const roof = [[-129.2, -36.7], [-129.2, 36.7], [-135.6, 36.7], [-138.4, -36.7]];
  slab(roof, 42.6, GRAVEL);
  const back = face(roof[2], roof[3]);
  wall(back, FOOT, 43.4);
  wall(face([-138.4, -36.7], [-129.2, -36.7]), FOOT, 43.4);
  ramps(1);
  ramps(-1);
  slab([[-128.9, -7], [-123.5, -7], [-123.5, 7], [-128.9, 7]], 35.3, GRAVEL);
  return gateway();
}

// ---------------------------------------------------------------- Place du Millénaire

const EAVES = 2; // du mur au bord du toit
// Bord du toit de l'immeuble nord, sens inverse des aiguilles ; le sud en est le miroir.
const TERRACE = [
  [83.7, 11.7], [104, 11.7], [104, 14.4], [108.3, 14.9], [110.6, 18.6], [114, 20.8], [119, 22.1], [126, 22.2], [181, 22.2], [233.7, 22.2],
  [233.7, 37.9], [181, 37.9], [122, 38], [115.6, 37.3], [109, 35.4], [102.6, 32], [98.6, 29.1], [92, 28.6], [90, 27.2], [83.7, 27.2],
];
const TIERS = [[33, 34.4, 0.8], [35.6, 37, 1.4], [38.2, 40.1, EAVES]];

/** Hautes baies verticales, sur un rez-de-chaussée à colonnes ou à soubassement. */
function tallFace(f, { shops, ground }) {
  const groups = Math.max(1, Math.round(f.length / 18.3));
  const span = f.length / groups;
  const each = span > 8 ? 6 : Math.max(1, Math.floor(span / 2.5));
  const pitch = span > 8 ? 2.4 : span / each;
  const holes = [];
  const flat = !shops;
  for (let g = 0; g < groups; g += 1) {
    const start = g * span + (span - each * pitch) / 2;
    for (let i = 0; i < each; i += 1) {
      const s = start + (i + 0.5) * pitch;
      if (shops) holes.push(hole(s, 1.2, 23.2, 32.6, { columns: 3, rows: 4 }));
      else holes.push(...[[23.3, 27.4], [28.2, 30.9], [31.5, 32.6], [20.1, 21.3]].map(([a, b]) => hole(s, 1.2, a, b, { flat })));
    }
    if (span > 14) for (const s of [g * span, (g + 1) * span]) {
      const [a, b] = s % f.length ? [s - 1.4, s + 1.4] : s ? [s - 1.4, s] : [0, 1.4];
      const [p, q] = [f.at(a, 0.25, 0), f.at(b, 0.25, 0)];
      const strip = (h0, h1, pattern) => quad([p[0], h0, p[2]], [q[0], h0, q[2]], [q[0], h1, q[2]], [p[0], h1, p[2]], LIGHT, pattern);
      strip(23, 32.9, ['ribs', 0.35]);
    }
  }
  if (!shops) {
    wall(f, FOOT, 33, holes);
    courses(f, ground, 21.8, holes, 0.8);
    return;
  }
  wall(f, 22, 33, holes, LIGHT);
  // Rez-de-chaussée en retrait, derrière piliers et colonnes jumelées.
  const n = Math.max(1, Math.round(f.length / 4.8));
  const width = f.length / n;
  const back = shifted(f, -2.4);
  wall(back, FOOT, 22, range(n).map((i) => hole((i + 0.5) * width, width * 0.7, ground - 1, 21.5, { columns: 4, rows: 2, flat: true })), SHADE);
  toward(DOWN, f.at(0, 0, 22), f.at(f.length, 0, 22), f.at(f.length, -2.4, 22), f.at(0, -2.4, 22), SHADE);
  for (let i = 0; i <= n; i += 1) {
    const s = Math.min(f.length - 0.45, Math.max(0.45, i * width));
    if (i % 2 || n < 3) block(f, s - 0.45, s + 0.45, -0.8, 0, FOOT, 22, STONE, false);
    else for (const x of [-0.3, 0.3]) {
      const [a, , b] = f.at(s + x, -0.4, 0);
      column([a, -b], 0.22, FOOT, 22, { sides: 7 });
    }
  }
}

/** Partie est : arcade, balustrades et quatre rangs de fenêtres carrées. */
function plainFace(f, { shops, ground }) {
  const n = Math.max(1, Math.round(f.length / 3.1));
  const pitch = f.length / n;
  const holes = range(n).flatMap((i) => {
    const s = (i + 0.5) * pitch;
    const low = shops ? hole(s, 2.2, ground - 1, 21.7, { arch: true, deep: 1.4, columns: 2, rows: 3 }) : hole(s, 1, 20, 21.3, { flat: true });
    return [low, ...[[22.9, 24.7], [25.5, 27.3], [28.1, 29.9], [30.7, 32.5]].map(([a, b]) => hole(s, 1.5, a, b, { flat: true }))];
  });
  wall(f, FOOT, 33, holes, LIGHT);
}

function millenniumBar(edge, side) {
  const line = track(track(edge, true).offset(-EAVES), true);
  line.faces().forEach((f) => {
    const [u, v] = [(f.a[0] + f.b[0]) / 2, side * ((f.a[1] + f.b[1]) / 2)];
    const options = { shops: v < 26 && u < 232, ground: 19.6 - (u - 90) * 0.0085 };
    (u > 181 ? plainFace : tallFace)(f, options);
    // Deux loggias superposées, entre les trois bandeaux.
    const n = Math.max(1, Math.round(f.length / 6));
    const pitch = f.length / n;
    for (const [low, high] of [[34.4, 35.6], [37, 38.2]]) {
      const back = shifted(f, -0.9);
      wall(back, low, high, range(n).map((i) => hole((i + 0.5) * pitch, Math.min(3.2, pitch * 0.55), low + 0.05, high - 0.15, { columns: 1, flat: true })), SHADE);
      for (let i = 0; i <= n; i += options.shops || u > 230 ? 1 : 2) {
        const s = Math.min(f.length - 0.4, Math.max(0.4, i * pitch));
        block(f, s - 0.4, s + 0.4, -0.9, 0.35, low, high, STONE, false);
      }
    }
  });
  for (const [low, high, deep] of TIERS) {
    sweep(line, [[-0.9, low], [deep - 0.45, low], [deep - 0.35, low + 0.75], [deep, low + 0.85], [deep, high], [-0.9, high]], LIGHT);
  }
  // Tore au-dessus du rez-de-chaussée.
  sweep(line, [[0, 21.8], [0.25, 21.85], [0.45, 22.15], [0.45, 22.5], [0.25, 22.8], [0, 22.85]], STONE);
  slab(line.offset(1.6), 39.3, GRAVEL);
  sweep(line, [[1.6, 40.1], [1.6, 39.3]], LIGHT);
  for (const u of [96.5, 117.5, 135.5, 153.5, 171.5, 189.8, 213.6]) {
    const v = u < 100 ? 22 : 33;
    const f = face([u - 1.7, side * v], [u + 1.7, side * v]);
    hut(f, 1.6, 39.3, 40.9, SHADE);
  }
}

// ---------------------------------------------------------------- Hémicycle, à l'est de la place

const BOW = [238.8, 0]; // centre de l'hémicycle
const BOW_WALL = 22.9;
const GATE = 6.5; // demi-largeur de la grande arche

/** Travée de l'hémicycle : petite arcade, haute arcade vitrée, deux fenêtres hautes. */
function bowBay(f, top, flat = false) {
  const [middle, wide] = [f.length / 2, Math.min(3.1, f.length * 0.72)];
  const attic = top > 39 ? [-0.26, 0.26].map((k) => hole(middle + k * f.length, 1.1, 38, 39.3, { flat: true })) : [];
  wall(f, FOOT, top, [
    hole(middle, Math.min(2, wide), 16.8, 21.6, { arch: true, deep: 0.7, rows: 3, flat }),
    hole(middle, wide, 23.7, 31.6, { arch: true, deep: 0.8, columns: 3, rows: 5, flat }),
    ...[-0.24, 0.24].map((k) => hole(middle + k * f.length, 1.15, 33.8, 35.7, { flat, rows: 1 })),
    ...attic,
  ], LIGHT);
}

/** Façade ordinaire des ailes : quatre fenêtres carrées sur une boutique. */
function officeFace(f, top) {
  const n = Math.max(1, Math.round(f.length / 3.4));
  const pitch = f.length / n;
  const holes = range(n).flatMap((i) => [hole((i + 0.5) * pitch, 2.3, 16.8, 21.4, { columns: 2, flat: true }),
    ...[[23.8, 25.8], [27, 29], [30.2, 32.2], [33.8, 35.7]].map(([a, b]) => hole((i + 0.5) * pitch, 1.5, a, b, { flat: true }))]);
  wall(f, FOOT, top, f.length > 2 ? holes : []);
}

function crescentHalf(points, bows, arches, top) {
  const line = track(points, true);
  line.faces().forEach((f, i) => {
    if (bows.includes(i)) bowBay(f, top);
    else if (arches.includes(i)) {
      const n = Math.round(f.length / 4.4);
      for (let k = 0; k < n; k += 1) bowBay(part(f, (k * f.length) / n, ((k + 1) * f.length) / n), top, true);
    } else if (Math.abs(f.a[1]) < GATE + 0.01 && Math.abs(f.b[1]) < GATE + 0.01) {
      // Piédroit de la grande arche : deux arcades aveugles.
      wall(f, FOOT, 36.4, [4, 10].map((s) => hole(s, 4.2, 23.5, 29.2, { arch: true, deep: 0.5, open: true })));
      quad(f.at(1.5, -0.5, 23), f.at(12.5, -0.5, 23), f.at(12.5, -0.5, 29.4), f.at(1.5, -0.5, 29.4), STONE);
    } else officeFace(f, top);
  });
  sweep(line, cornice(22.1, 22.9, 0.35), STONE);
  sweep(line, cornice(32.2, 33.2, 0.5), STONE);
  sweep(line, [[0, 36], [0.3, 36.1], [0.3, 36.5], [0.8, 36.8], [0.8, 37.4], [0, 37.4]], STONE);
  sweep(line, [[0, top - 0.6], [0.5, top - 0.4], [0.5, top + 0.4], [-0.35, top + 0.4], [-0.35, top]], LIGHT);
  slab(points, top, ZINC);
}

function dome([u, v], r, low, rise) {
  for (let k = 0; k < 5; k += 1) {
    const [a, b] = [(PI * k) / 10, (PI * (k + 1)) / 10];
    column([u, v], r * cos(a), low + rise * sin(a), low + rise * sin(b), { sides: 16, top: r * cos(b), color: LEAD });
  }
}

function raised(points, low, high, color = STONE, rows = []) {
  const line = track(points, true);
  line.faces().forEach((f) => {
    const n = Math.floor(f.length / 2.5);
    wall(f, low, high, rows.length && n ? range(n).flatMap((i) => rows.map(([a, b]) => hole(((i + 0.5) * f.length) / n, 1.3, a, b, { flat: true }))) : [], color);
  });
  sweep(line, [[0, high - 0.5], [0.3, high - 0.4], [0.3, high + 0.15], [0, high + 0.15]], LIGHT);
  slab(points, high, GRAVEL);
}

function crescent() {
  const n = 6;
  const [from, to] = [Math.acos((242.2 - BOW[0]) / BOW_WALL), Math.asin(GATE / BOW_WALL)];
  const bow = arc(BOW, BOW_WALL, from, (from - to) / n, n);
  const inner = bow.at(-1)[0];
  crescentHalf([[273.8, GATE], [273.8, 61], [242.2, 61], ...bow], range(n).map((i) => i + 3), [0], 38.9);
  crescentHalf([...mirror(bow), [242.2, -55], [247.4, -66], [260, -88.8], [273.8, -86.2], [273.8, -62.8], [266, -62.6], [266, -59], [268.4, -54.6],
    [268.4, -45], [265.6, -37], [265.6, -35.2], [273.8, -35], [273.8, -GATE]], range(n), [n + 12], 40.1);

  // Grande arche en plein cintre dans l'axe, et le bloc qu'elle porte.
  const [spring, crown] = [29.6, 36.4];
  const turns = 16;
  const vault = range(turns + 1).map((i) => [GATE * cos((PI * i) / turns), spring + GATE * sin((PI * i) / turns)]);
  for (let i = 0; i < turns; i += 1) {
    const [[v, h], [w, g]] = [vault[i], vault[i + 1]];
    toward([0, spring - (h + g) / 2, (v + w) / 2], [inner, h, -v], [inner, g, -w], [273.8, g, -w], [273.8, h, -v], STONE);
    for (const u of [inner, 273.8]) toward([u - 267, 0, 0], [u, h, -v], [u, g, -w], [u, crown + 1, -w], [u, crown + 1, -v], LIGHT);
  }
  const top = [[261, -12.6], [273.8, -12.6], [273.8, 12.6], [261, 12.6]];
  sweep(track(top, true), cornice(36.6, 37.4, 0.7), STONE);
  raised(top, 37, 43.3, LIGHT, [[38.2, 41.7]]);
  column([267.3, 0], 5.6, 43.3, 43.8, { sides: 16 });
  dome([267.3, 0], 5.3, 43.8, 3.4);

  raised([[251, -41], [261.4, -41], [261.4, -27.8], [251, -27.8]], 40.1, 43.4);
  raised([[257, 28], [267, 28], [267, 38], [257, 38]], 38.9, 42.2);
  raised([[258.2, -86.5], [273.8, -84.8], [273.8, -78], [267.6, -78], [266, -64], [257.6, -66.3], [259.8, -78.4], [255.8, -80.8]], 40.1, 46.1, STONE, [[41.4, 43.4]]);
  dome([266.8, -82.6], 3, 46.1, 5.3);
}

export function build() {
  stone = new Facets({ glow: 0.25 });
  lamps = new Facets({ glow: 0.8 });
  dice = 20011;
  goldenSquare();
  const sign = cityStairs();
  millenniumBar(TERRACE, 1);
  millenniumBar(mirror(TERRACE), -1);
  crescent();
  const group = new THREE.Group();
  group.add(stone.mesh(), lamps.mesh(), sign);
  return group;
}
