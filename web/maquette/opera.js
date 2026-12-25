// Opéra Comédie de Montpellier (Cassien-Bernard, 1888). Plan en trapèze, altitudes et toitures mesurés sur le
// LiDAR HD de l'IGN ; étages et ouvertures relevés sur des photos à 360° redressées dans le plan des façades.
// Repère : u de l'arrière vers la place de la Comédie (nord-est), v vers la gauche (nord-ouest), h altitude ; en mètres.
import * as THREE from '../vendor/three/three.module.min.js';
import { Facets } from './monuments.js';

// Plan des murs.
const REAR = -37.5;
const FRONT = 36.4; // pavillons de la façade
const BAY = 37.6; // avant-corps
const LOGGIA = 36.6; // fond des grandes baies, derrière les colonnes
const AXIS = 0.5; // axe de la façade, un peu décalé dans le trapèze
const BAY_HALF = 12.1;
const STEP = 6.15; // entraxe des portes et des baies
const REAR_CORNER = 9.3; // longueur des pavillons d'angle arrière, le long des côtés
const MIDDLE = [-2.7, 4.8]; // pavillon central des façades latérales
const WING = 27.3; // début des pavillons de façade
const JUT = 0.4; // saillie des pavillons latéraux
const south = (u) => -20.3 + 0.0872 * u;
const north = (u) => 20.15 - 0.059 * u;

// Altitudes.
const FOOT = 29.5; // sous le terrain le plus bas
const PORCH = 34.9; // parvis
const SOCLE = 35; // bandeau du soubassement, sur les côtés
const NOBLE = 41.6; // bandeau de l'étage
const ARCHITRAVE = 51.6;
const TOP = 54.2; // corniche de la façade
const PARAPET = 55.6;
const WING_TOP = 51; // corniche des côtés
const REAR_TOP = 51.4;
const GABLE_TOP = 53.6;

const WALL = '#eae0c9';
const BASE = '#e0d5bb';
const RUSTIC = '#c9bb9c'; // bossages vermiculés
const TRIM = '#f1e9d6';
const SHADE = '#cfc3a8';
const STATUE = '#ddd2ba';
const ZINC = '#c3ccd3';
const ZINC_DARK = '#aab4bd';
const LEAD = '#8d969e';
const DOOR = '#1f5650';
const DOOR_LIGHT = '#3c7a72';
const PANE = '#6f8494';
const FRAME = '#dfe5e8';
const LOUVRE = '#8b929b';
const IRON = '#2e4a45';
const ground = (u) => 31.3 + 0.032 * (u + 38);

// ---------- Outils ----------

/** Mur vertical de A à B, l'extérieur à droite : (abscisse, altitude, saillie) → point. */
function side([au, av], [bu, bv]) {
  const long = Math.hypot(bu - au, bv - av);
  const [ru, rv] = [(bu - au) / long, (bv - av) / long];
  const face = (s, h, d = 0) => [au + ru * s + rv * d, h, -(av + rv * s - ru * d)];
  return Object.assign(face, { long });
}

const rect = (shape, face, s0, s1, h0, h1, color, d = 0) =>
  shape.quad(face(s0, h0, d), face(s1, h0, d), face(s1, h1, d), face(s0, h1, d), color);

/** Pierre en saillie sur un mur, sans face arrière. */
function block(shape, face, s0, s1, h0, h1, out, color, from = 0) {
  rect(shape, face, s0, s1, h0, h1, color, out);
  shape.quad(face(s0, h1, out), face(s1, h1, out), face(s1, h1, from), face(s0, h1, from), color);
  shape.quad(face(s0, h0, from), face(s1, h0, from), face(s1, h0, out), face(s0, h0, out), color);
  shape.quad(face(s0, h0, from), face(s0, h0, out), face(s0, h1, out), face(s0, h1, from), color);
  shape.quad(face(s1, h0, out), face(s1, h0, from), face(s1, h1, from), face(s1, h1, out), color);
}

/** Fronton triangulaire en saillie. */
function gable(shape, face, s0, s1, h0, h1, out, color) {
  const mid = (s0 + s1) / 2;
  const [a, b, c] = [[s0, h0], [s1, h0], [mid, h1]];
  shape.quad(face(...a, out), face(...b, out), face(...c, out), face(...c, out), color);
  shape.quad(face(...b, out), face(...b), face(...c), face(...c, out), TRIM);
  shape.quad(face(...c, out), face(...c), face(...a), face(...a, out), TRIM);
  shape.quad(face(...a), face(...b), face(...b, out), face(...a, out), color);
}

/** Baie : axe s, largeur, bas, sommet ; `round` : linteau en plein cintre. */
const hole = (s, wide, low, high, round = false) => ({ s, wide, low, high, round });
const spring = ({ high, wide, round }) => (round ? high - wide / 2 : high);
/** Contour haut de la baie, de gauche à droite. */
function crown(opening, grow = 0) {
  const { s, wide, high, round } = opening;
  const half = wide / 2 + grow;
  if (!round) return [[s - half, high + grow], [s + half, high + grow]];
  return Array.from({ length: 13 }, (_, i) => {
    const angle = Math.PI * (1 - i / 12);
    return [s + half * Math.cos(angle), spring(opening) + half * Math.sin(angle)];
  });
}
/** Hauteur sous l'arc à l'abscisse s. */
const reach = (o, s) => (o.round ? spring(o) + Math.sqrt(Math.max(0, (o.wide / 2) ** 2 - (s - o.s) ** 2)) : o.high);

/** Mur percé de baies, avec leurs tableaux de profondeur `deep`. */
function wall(shape, face, s0, s1, h0, h1, color, holes = [], deep = 0.45) {
  let edge = s0;
  for (const o of [...holes].sort((a, b) => a.s - b.s)) {
    const [a, b] = [o.s - o.wide / 2, o.s + o.wide / 2];
    rect(shape, face, edge, a, h0, h1, color);
    if (o.low > h0) rect(shape, face, a, b, h0, o.low, color);
    const arc = crown(o);
    for (let i = 1; i < arc.length; i += 1) {
      const [p, q] = [arc[i - 1], arc[i]];
      shape.quad(face(...p), face(...q), face(q[0], h1), face(p[0], h1), color);
      shape.quad(face(...p, -deep), face(...q, -deep), face(...q), face(...p), SHADE);
    }
    const top = spring(o);
    shape.quad(face(a, o.low), face(a, o.low, -deep), face(a, top, -deep), face(a, top), SHADE);
    shape.quad(face(b, o.low, -deep), face(b, o.low), face(b, top), face(b, top, -deep), SHADE);
    shape.quad(face(a, o.low), face(b, o.low), face(b, o.low, -deep), face(a, o.low, -deep), TRIM);
    edge = b;
  }
  rect(shape, face, edge, s1, h0, h1, color);
}

/** Assises en bossage, une sur deux, interrompues par les baies. */
function rustic(shape, face, s0, s1, h0, h1, holes = [], margin = 0.3) {
  const count = Math.round((h1 - h0) / 0.84);
  const pitch = (h1 - h0) / count;
  for (let i = 0; i < count; i += 1) {
    const [low, high] = [h0 + (i + 0.46) * pitch, h0 + (i + 0.96) * pitch];
    let edge = s0;
    const cut = (end) => { if (end - edge > 0.15) block(shape, face, edge, end, low, high, 0.09, RUSTIC); };
    for (const o of [...holes].sort((a, b) => a.s - b.s)) {
      if (o.low > high || o.high + margin < low) continue;
      const above = Math.max(0, low - spring(o));
      const half = o.round ? Math.sqrt(Math.max(0, (o.wide / 2 + margin) ** 2 - above ** 2)) : o.wide / 2 + margin;
      cut(o.s - half);
      edge = o.s + half;
    }
    cut(s1);
  }
}

/** Chaînes d'angle : pierres longues et courtes. */
function quoins(shape, face, s0, s1, h0, h1) {
  const count = Math.round((h1 - h0) / 0.86);
  const pitch = (h1 - h0) / count;
  for (let i = 0; i < count; i += 1) {
    const [low, high] = [h0 + (i + 0.3) * pitch, h0 + (i + 0.82) * pitch];
    block(shape, face, s0, s0 + 1.05, low, high, 0.09, RUSTIC);
    block(shape, face, s1 - 1.05, s1, low, high, 0.09, RUSTIC);
  }
}

/** Remplissage d'une baie : vitrage et petits bois, porte ou persiennes. */
function fill([solid, light], face, o, { deep = 0.45, columns = 2, rows = 3, pane = PANE, frame = FRAME, bar = 0.09 } = {}) {
  const shape = pane === PANE ? light : solid;
  const [a, b] = [o.s - o.wide / 2, o.s + o.wide / 2];
  const top = spring(o);
  rect(shape, face, a, b, o.low, top, pane, -deep);
  if (o.round) {
    const arc = crown(o);
    for (let i = 1; i < arc.length; i += 1) shape.quad(face(o.s, top, -deep), face(...arc[i], -deep), face(...arc[i - 1], -deep), face(o.s, top, -deep), pane);
  }
  const near = -deep + 0.06;
  for (let i = 0; i <= columns; i += 1) {
    const s = a + ((b - a) * i) / columns + (i === 0 ? bar : i === columns ? -bar : 0);
    rect(solid, face, s - bar, s + bar, o.low, reach(o, s) - 0.02, frame, near);
  }
  for (let j = 0; j <= rows; j += 1) {
    const h = o.low + ((top - o.low) * j) / rows;
    rect(solid, face, a, b, h, h + bar * 1.6, frame, near);
  }
}

/** Archivolte : anneau en saillie autour d'un arc. */
function archivolt(shape, face, o, wide, out, color = TRIM) {
  const [inner, outer] = [crown(o), crown(o, wide)];
  for (let i = 1; i < inner.length; i += 1) {
    shape.quad(face(...inner[i - 1], out), face(...inner[i], out), face(...outer[i], out), face(...outer[i - 1], out), color);
    shape.quad(face(...outer[i - 1], out), face(...outer[i], out), face(...outer[i]), face(...outer[i - 1]), color);
  }
}

/** Moulure filée le long d'un tracé en plan, retournée d'onglet ; profil : [saillie, altitude] de bas en haut. */
function moulding(shape, path, profile, color) {
  const ways = path.slice(1).map(([u, v], i) => {
    const long = Math.hypot(u - path[i][0], v - path[i][1]);
    return [(v - path[i][1]) / long, -(u - path[i][0]) / long];
  });
  const at = path.map(([u, v], i) => {
    const [p, q] = [ways[Math.max(0, i - 1)], ways[Math.min(ways.length - 1, i)]];
    const share = 1 + p[0] * q[0] + p[1] * q[1];
    return ([d, h]) => [u + (d * (p[0] + q[0])) / share, h, -(v + (d * (p[1] + q[1])) / share)];
  });
  for (let i = 1; i < path.length; i += 1) {
    for (let k = 1; k < profile.length; k += 1) {
      shape.quad(at[i - 1](profile[k - 1]), at[i](profile[k - 1]), at[i](profile[k]), at[i - 1](profile[k]), color);
    }
  }
  for (const [end, flip] of [[at[0], false], [at[at.length - 1], true]]) {
    for (let k = 1; k < profile.length; k += 1) {
      const [low, high] = [profile[k - 1], profile[k]];
      const ring = [end([0, low[1]]), end(low), end(high), end([0, high[1]])];
      shape.quad(...(flip ? ring.reverse() : ring), color);
    }
  }
}

/** Solide de révolution, d'axe vertical ; `tones` : teintes alternées des cannelures. */
function turned(shape, u, v, profile, count, tones) {
  const at = (i, [r, h]) => {
    const angle = (2 * Math.PI * (i + 0.5)) / count;
    return [u + r * Math.cos(angle), h, -(v + r * Math.sin(angle))];
  };
  for (let i = 0; i < count; i += 1) {
    for (let k = 1; k < profile.length; k += 1) {
      shape.quad(at(i, profile[k - 1]), at(i + 1, profile[k - 1]), at(i + 1, profile[k]), at(i, profile[k]), tones[i % tones.length]);
    }
  }
}

/** Volume ovoïde, pour les sculptures : centre et demi-axes en (u, v, h). */
function blob(shape, [u, v, h], [ru, rv, rh], color = STATUE, count = 8) {
  const at = (i, j) => {
    const [a, b] = [(2 * Math.PI * i) / count, Math.PI * (j / 5 - 0.5)];
    return [u + ru * Math.cos(a) * Math.cos(b), h + rh * Math.sin(b), -(v + rv * Math.sin(a) * Math.cos(b))];
  };
  for (let i = 0; i < count; i += 1) for (let j = 0; j < 5; j += 1) shape.quad(at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1), color);
}

/** Membre fuselé entre deux points [u, v, h] ; section ronde, bouts arrondis par un cône. */
function limb(shape, from, to, r0, r1, color = STATUE) {
  const [a, b] = [from, to].map(([u, v, h]) => new THREE.Vector3(u, h, -v));
  const way = b.clone().sub(a).normalize();
  const across = new THREE.Vector3(1, 0, 0).addScaledVector(way, -way.x).normalize();
  const up = way.clone().cross(across);
  const at = (p, r, i) => p.clone().addScaledVector(across, r * Math.cos((i * Math.PI) / 3)).addScaledVector(up, r * Math.sin((i * Math.PI) / 3)).toArray();
  const [tail, head] = [a.clone().addScaledVector(way, -r0 * 0.6), b.clone().addScaledVector(way, r1 * 0.6)];
  for (let i = 0; i < 6; i += 1) {
    shape.quad(at(a, r0, i), at(a, r0, i + 1), at(b, r1, i + 1), at(b, r1, i), color);
    shape.quad(tail.toArray(), at(a, r0, i + 1), at(a, r0, i), tail.toArray(), color);
    shape.quad(at(b, r1, i), at(b, r1, i + 1), head.toArray(), head.toArray(), color);
  }
}

/** Toit : polygone [u, v, h] vu de dessus dans le sens inverse des aiguilles d'une montre. */
function roof(shape, ring, color = ZINC) {
  const p = ring.map(([u, v, h]) => [u, h, -v]);
  for (let i = 1; i < p.length - 1; i += 2) shape.quad(p[0], p[i], p[i + 1], p[Math.min(i + 2, p.length - 1)], color);
}

/** Murs entre deux altitudes, le long d'un tracé [u, v, haut]. */
function curtain(shape, path, low, color) {
  for (let i = 1; i < path.length; i += 1) {
    const [a, b] = [path[i - 1], path[i]];
    shape.quad([a[0], low, -a[1]], [b[0], low, -b[1]], [b[0], b[2], -b[1]], [a[0], a[2], -a[1]], color);
  }
}

// ---------- Profils ----------

const cornice = (top, out) => [
  [0, top - 1.5], [0.12, top - 1.45], [0.12, top - 1.15], [0.32, top - 1], [0.32, top - 0.72],
  [out - 0.15, top - 0.6], [out - 0.12, top - 0.3], [out, top - 0.12], [out, top], [0, top + 0.02]];
const string = (top, out, tall = 0.5) => [[0, top - tall], [out * 0.5, top - tall], [out * 0.6, top - tall * 0.5], [out, top - tall * 0.35], [out, top], [0, top + 0.02]];

/** Modillons sous une corniche. */
function brackets(shape, face, s0, s1, top, out, pitch = 0.62) {
  const count = Math.round((s1 - s0) / pitch);
  for (let i = 0; i < count; i += 1) {
    const s = s0 + ((i + 0.5) * (s1 - s0)) / count;
    block(shape, face, s - 0.13, s + 0.13, top - 0.9, top - 0.6, out - 0.2, TRIM, 0.3);
  }
}

// ---------- Façade de la place ----------

const bayFace = side([BAY, AXIS - BAY_HALF], [BAY, AXIS + BAY_HALF]);
const loggia = side([LOGGIA, AXIS - BAY_HALF], [LOGGIA, AXIS + BAY_HALF]);
const pavilions = [
  side([FRONT, south(FRONT)], [FRONT, AXIS - BAY_HALF]),
  side([FRONT, AXIS + BAY_HALF], [FRONT, north(FRONT)]),
];
const bays = [-1, 0, 1].map((i) => BAY_HALF + i * STEP);

/** Colonne corinthienne cannelée. */
function column(shape, u, v, r, low, high, count = 16) {
  const cap = r * 2.3;
  turned(shape, u, v, [[r * 1.4, low], [r * 1.4, low + r * 0.5], [r * 1.15, low + r * 0.55], [r * 1.2, low + r * 0.9], [r, low + r]], 12, [TRIM]);
  turned(shape, u, v, [[r, low + r], [r * 0.86, high - cap]], count, [WALL, SHADE]);
  turned(shape, u, v, [[r * 0.95, high - cap], [r * 1.1, high - cap * 0.6], [r * 1.0, high - cap * 0.55], [r * 1.25, high - cap * 0.25], [r * 1.5, high - r * 0.25]], 8, [TRIM, STATUE]);
  const face = side([u + r * 1.35, v - r * 1.35], [u + r * 1.35, v + r * 1.35]);
  block(shape, face, 0, face.long, high - r * 0.3, high, 0, TRIM, -r * 2.7);
}

function groundFloor(shapes) {
  const [solid] = shapes;
  const doors = bays.map((s) => hole(s, 2.85, PORCH, 39.9));
  wall(solid, bayFace, 0, bayFace.long, FOOT, NOBLE, BASE, doors, 0.7);
  rustic(solid, bayFace, 0, bayFace.long, 35.7, NOBLE - 0.5, doors, 0.42);
  for (const o of doors) {
    fill(shapes, bayFace, o, { deep: 0.7, columns: 2, rows: 2, pane: DOOR, frame: DOOR_LIGHT, bar: 0.06 });
    rect(solid, bayFace, o.s - 1.3, o.s + 1.3, 38.7, 39.7, DOOR_LIGHT, -0.6);
    for (const s of [o.s - 1.64, o.s + 1.42]) block(solid, bayFace, s, s + 0.22, PORCH, 40.15, 0.12, TRIM);
    block(solid, bayFace, o.s - 1.64, o.s + 1.64, 39.9, 40.2, 0.14, TRIM);
    block(solid, bayFace, o.s - 0.65, o.s + 0.65, 40.2, 41.2, 0.16, TRIM);
    blob(solid, [BAY + 0.2, AXIS - BAY_HALF + o.s, 40.7], [0.3, 0.42, 0.45]);
    block(solid, bayFace, o.s - 1.9, o.s + 1.9, PORCH - 1, PORCH + 0.02, 0.7, SHADE); // seuil
  }
  for (const [side_, face] of pavilions.entries()) {
    const door = hole(face.long / 2, 1.45, 34.6, 38.7);
    wall(solid, face, 0, face.long, FOOT, NOBLE, BASE, [door], 0.5);
    rustic(solid, face, 0, face.long, 35.7, NOBLE - 0.5, [door], 0.3);
    fill(shapes, face, door, { deep: 0.5, rows: 2, pane: DOOR, frame: DOOR_LIGHT, bar: 0.05 });
    block(solid, face, door.s - 0.4, door.s + 0.4, 38.9, 39.7, 0.2, STATUE);
    const steps = side_ ? 2 : 4;
    for (let i = 0; i < steps; i += 1) block(solid, face, door.s - 1.2 - i * 0.3, door.s + 1.2 + i * 0.3, 33, 34.6 - i * 0.17, 0.5 + i * 0.33, SHADE);
  }
  // Retours de l'avant-corps.
  for (const face of [side([LOGGIA - 0.4, AXIS - BAY_HALF], [BAY, AXIS - BAY_HALF]), side([BAY, AXIS + BAY_HALF], [LOGGIA - 0.4, AXIS + BAY_HALF])]) {
    rect(solid, face, 0, face.long, FOOT, NOBLE, BASE);
    rustic(solid, face, 0, face.long, 35.7, NOBLE - 0.5);
  }
  // Lanternes murales.
  for (const s of [-9.8, -7.9, -3, 3, 7.9, 9.8]) {
    block(solid, bayFace, BAY_HALF + s - 0.16, BAY_HALF + s + 0.16, 38.4, 39.3, 0.6, IRON, 0.25);
    block(solid, bayFace, BAY_HALF + s - 0.05, BAY_HALF + s + 0.05, 37.9, 38.4, 0.5, IRON);
  }
}

/** Étage noble : trois grandes baies cintrées sur colonnettes, entre des colonnes colossales. */
function nobleFloor(shapes) {
  const [solid] = shapes;
  const windows = bays.map((s) => hole(s, 3.2, 43.05, 49.75, true));
  wall(solid, loggia, 0, loggia.long, NOBLE, ARCHITRAVE, WALL, windows, 0.5);
  solid.quad(bayFace(0, NOBLE), bayFace(bayFace.long, NOBLE), loggia(loggia.long, NOBLE), loggia(0, NOBLE), TRIM);
  for (const o of windows) {
    fill(shapes, loggia, o, { deep: 0.5, columns: 4, rows: 5, bar: 0.075 });
    archivolt(solid, loggia, o, 0.55, 0.3);
    archivolt(solid, loggia, { ...o, wide: 4.3, high: 50.3 }, 0.3, 0.42, WALL);
    const v = AXIS - BAY_HALF + o.s;
    for (const way of [-1, 1]) {
      // Colonnette, son sommier, et figure couchée sur l'arc.
      column(solid, LOGGIA + 0.4, v + way * 2, 0.24, 43.3, 47.75, 10);
      block(solid, loggia, o.s + way * 2 - 0.42, o.s + way * 2 + 0.42, 42.2, 43.3, 0.75, TRIM);
      block(solid, loggia, o.s + way * 2 - 0.42, o.s + way * 2 + 0.42, 47.75, 48.3, 0.72, TRIM);
      figure(solid, LOGGIA + 0.35, v, way);
    }
    // Balcon.
    block(solid, bayFace, o.s - 2.35, o.s + 2.35, 41.9, 42.2, 0.55, TRIM);
    balustrade(solid, bayFace, o.s - 2.1, o.s + 2.1, 42.2, 43.15, 0.35);
    for (const s of [o.s - 2, o.s + 1.6]) block(solid, bayFace, s, s + 0.4, 41.1, 41.9, 0.42, TRIM);
  }
  for (const s of [-9.2, -3.08, 3.08, 9.2]) {
    block(solid, bayFace, BAY_HALF + s - 0.75, BAY_HALF + s + 0.75, NOBLE, 42.35, 0.12, TRIM, -1);
    column(solid, BAY - 0.52, AXIS + s, 0.53, 42.35, ARCHITRAVE);
  }
  // Pilastres d'extrémité.
  for (const s of [-11.35, 11.35]) {
    block(solid, bayFace, BAY_HALF + s - 0.6, BAY_HALF + s + 0.6, NOBLE, 42.7, 0.08, TRIM, -1);
    block(solid, bayFace, BAY_HALF + s - 0.48, BAY_HALF + s + 0.48, 42.7, 50.4, -0.02, WALL, -1);
    for (const t of [-0.25, 0, 0.25]) block(solid, bayFace, BAY_HALF + s + t - 0.07, BAY_HALF + s + t + 0.07, 43, 50.2, 0.03, TRIM);
    block(solid, bayFace, BAY_HALF + s - 0.55, BAY_HALF + s + 0.55, 50.4, 51.1, 0.06, STATUE, -1);
    block(solid, bayFace, BAY_HALF + s - 0.68, BAY_HALF + s + 0.68, 51.1, ARCHITRAVE, 0.16, TRIM, -1);
  }
  for (const way of [-1, 1]) {
    const v = AXIS + way * BAY_HALF;
    const face = way < 0 ? side([LOGGIA - 0.4, v], [BAY - 0.15, v]) : side([BAY - 0.15, v], [LOGGIA - 0.4, v]);
    rect(solid, face, 0, face.long, NOBLE, ARCHITRAVE, WALL);
  }
  for (const face of pavilions) {
    const o = hole(face.long / 2, 1.5, 42.9, 46.4);
    wall(solid, face, 0, face.long, NOBLE, ARCHITRAVE, WALL, [o], 0.4);
    quoins(solid, face, 0.1, face.long - 0.05, 42.2, 51.4);
    fill(shapes, face, o, { deep: 0.4 });
    casing(solid, face, o, true);
    // Cartouche gravé.
    block(solid, face, o.s - 1, o.s + 1, 49, 49.8, 0.08, TRIM);
    rect(solid, face, o.s - 0.85, o.s + 0.85, 49.12, 49.68, SHADE, 0.1);
  }
}

/** Figure allongée dans un écoinçon, contre l'arc. */
function figure(shape, u, v, way) {
  const at = (s, h, du = 0) => [u + du, v + way * s, h];
  limb(shape, at(2.35, 49.75), at(2.15, 50.55), 0.3, 0.24);
  limb(shape, at(2.35, 49.75), at(2.72, 48.9), 0.3, 0.14);
  limb(shape, at(2.2, 50.45), at(1.35, 50.95), 0.13, 0.09);
  blob(shape, at(2.02, 50.92, 0.08), [0.2, 0.2, 0.25], STATUE, 6);
}

/** Encadrement de fenêtre à bossages, coiffé d'un fronton. */
function casing(shape, face, o, sculpted = false) {
  const half = o.wide / 2;
  for (const way of [-1, 1]) {
    const s = o.s + way * (half + 0.16);
    block(shape, face, s - 0.16, s + 0.16, o.low, o.high + 0.25, 0.1, TRIM);
    for (let h = o.low + 0.25; h < o.high - 0.3; h += 0.85) block(shape, face, s - 0.3, s + 0.3, h, h + 0.4, 0.16, RUSTIC);
  }
  block(shape, face, o.s - half - 0.4, o.s + half + 0.4, o.low - 0.28, o.low, 0.25, TRIM);
  block(shape, face, o.s - half - 0.32, o.s + half + 0.32, o.high, o.high + 0.6, 0.12, TRIM);
  block(shape, face, o.s - half - 0.7, o.s + half + 0.7, o.high + 0.6, o.high + 0.82, 0.42, TRIM);
  gable(shape, face, o.s - half - 0.7, o.s + half + 0.7, o.high + 0.82, o.high + 1.55, 0.4, WALL);
  block(shape, face, o.s - 0.22, o.s + 0.22, o.high, o.high + 0.7, 0.3, STATUE);
  if (sculpted) {
    const [u, , z] = face(o.s, 0, 0.35);
    blob(shape, [u, -z, o.high + 1.35], [0.38, 0.38, 0.62]);
  }
}

function balustrade(shape, face, s0, s1, low, high, out) {
  block(shape, face, s0, s1, low, low + 0.16, out + 0.1, TRIM, out - 0.25);
  block(shape, face, s0, s1, high - 0.18, high, out + 0.12, TRIM, out - 0.27);
  rect(shape, (s, h, d) => face(s0 + s1 - s, h, d), s0, s1, high - 0.18, high, TRIM, out - 0.27);
  for (const s of [s0, s1 - 0.4]) block(shape, face, s, s + 0.4, low, high - 0.1, out + 0.06, TRIM, out - 0.22);
  const count = Math.round((s1 - s0 - 0.8) / 0.32);
  for (let i = 0; i < count; i += 1) {
    const s = s0 + 0.4 + ((i + 0.5) * (s1 - s0 - 0.8)) / count;
    const [u, , z] = face(s, 0, out - 0.08);
    const mid = low + (high - low) * 0.4;
    turned(shape, u, -z, [[0.06, low + 0.1], [0.12, mid], [0.05, high - 0.15]], 4, [TRIM]);
  }
}

/** Entablement, parapet et groupe de l'horloge. */
function crowning(shapes) {
  const [solid] = shapes;
  const path = [[WING, south(WING) - JUT], [FRONT, south(FRONT) - JUT], [FRONT, AXIS - BAY_HALF], [BAY, AXIS - BAY_HALF],
    [BAY, AXIS + BAY_HALF], [FRONT, AXIS + BAY_HALF], [FRONT, north(FRONT) + JUT], [WING, north(WING) + JUT]];
  const flat = path.map(([u, v]) => [u, v, TOP - 1.4]);
  curtain(solid, flat, ARCHITRAVE, WALL);
  solid.quad(loggia(0, ARCHITRAVE), loggia(loggia.long, ARCHITRAVE), bayFace(bayFace.long, ARCHITRAVE), bayFace(0, ARCHITRAVE), SHADE);
  moulding(solid, path, string(ARCHITRAVE + 0.45, 0.14, 0.42), TRIM);
  moulding(solid, path, cornice(TOP, 0.85), TRIM);
  for (const [i, a] of path.slice(0, -1).entries()) {
    const face = side(a, path[i + 1]);
    if (face.long > 2) brackets(solid, face, 0.1, face.long - 0.1, TOP, 0.85);
  }
  inscription(solid, side([BAY + 0.02, AXIS - 3], [BAY + 0.02, AXIS + 3]), 3, 52.22);
  // Parapet de l'avant-corps, plein aux bouts, à balustres au milieu.
  const crest = side([BAY - 0.05, AXIS - BAY_HALF], [BAY - 0.05, AXIS + BAY_HALF]);
  const ends = [[0, 4.5], [2 * BAY_HALF - 4.5, 2 * BAY_HALF]];
  for (const [a, b] of ends) block(solid, crest, a, b, TOP, PARAPET, 0, WALL, -0.6);
  for (const [a, b] of [[4.5, 8.6], [2 * BAY_HALF - 8.6, 2 * BAY_HALF - 4.5]]) balustrade(solid, crest, a, b, TOP, PARAPET, -0.2);
  block(solid, crest, -0.1, 4.5, PARAPET - 0.2, PARAPET, 0.12, TRIM, -0.7);
  block(solid, crest, 2 * BAY_HALF - 4.5, 2 * BAY_HALF + 0.1, PARAPET - 0.2, PARAPET, 0.12, TRIM, -0.7);
  rect(solid, side([BAY - 0.65, AXIS + BAY_HALF], [BAY - 0.65, AXIS - BAY_HALF]), 0, 4.5, TOP, PARAPET, WALL);
  rect(solid, side([BAY - 0.65, AXIS + BAY_HALF], [BAY - 0.65, AXIS - BAY_HALF]), 2 * BAY_HALF - 4.5, 2 * BAY_HALF, TOP, PARAPET, WALL);
  for (const s of [-10.2, -8.8, 8.8, 10.2]) urn(solid, BAY - 0.4, AXIS + s, PARAPET, 0.75);
  for (const [u, v] of [[FRONT - 0.6, south(FRONT) + 0.6], [FRONT - 0.6, north(FRONT) - 0.6]]) {
    turned(solid, u, v, [[0.6, TOP], [0.6, TOP + 0.75], [0, TOP + 0.76]], 4, [TRIM]);
    urn(solid, u, v, TOP + 0.7, 1.75);
  }
  clock(solid);
}

// Tracé des lettres dans un carré de côté 1 : traits [x0, y0, x1, y1].
const LETTERS = {
  O: [[0, 0, 0, 1], [0, 1, 0.7, 1], [0.7, 1, 0.7, 0], [0.7, 0, 0, 0]],
  P: [[0, 0, 0, 1], [0, 1, 0.6, 1], [0.6, 1, 0.6, 0.5], [0.6, 0.5, 0, 0.5]],
  E: [[0, 0, 0, 1], [0, 1, 0.6, 1], [0, 0.5, 0.5, 0.5], [0, 0, 0.6, 0]],
  R: [[0, 0, 0, 1], [0, 1, 0.6, 1], [0.6, 1, 0.6, 0.5], [0.6, 0.5, 0, 0.5], [0.25, 0.5, 0.65, 0]],
  A: [[0, 0, 0.35, 1], [0.35, 1, 0.7, 0], [0.15, 0.35, 0.55, 0.35]],
  C: [[0.65, 1, 0, 1], [0, 1, 0, 0], [0, 0, 0.65, 0]],
  M: [[0, 0, 0, 1], [0, 1, 0.4, 0.3], [0.4, 0.3, 0.8, 1], [0.8, 1, 0.8, 0]],
  D: [[0, 0, 0, 1], [0, 1, 0.45, 1], [0.45, 1, 0.7, 0.5], [0.7, 0.5, 0.45, 0], [0.45, 0, 0, 0]],
  I: [[0, 0, 0, 1]],
  '-': [[0, 0.5, 0.8, 0.5]],
};

/** « OPERA — COMEDIE », en creux dans la frise. */
function inscription(shape, face, s, h) {
  block(shape, face, s - 3.3, s + 3.3, h - 0.12, h + 0.52, 0.03, TRIM);
  const tall = 0.38;
  let x = s - 2.9;
  for (const letter of 'OPERA - COMEDIE') {
    for (const [x0, y0, x1, y1] of LETTERS[letter] ?? []) {
      const long = Math.hypot(x1 - x0, y1 - y0);
      const [dx, dy] = [(-(y1 - y0) / long) * 0.035, ((x1 - x0) / long) * 0.035];
      const at = (px, py, k) => face(x + px * tall + k * dx, h + py * tall + k * dy, 0.045);
      shape.quad(at(x0, y0, -1), at(x1, y1, -1), at(x1, y1, 1), at(x0, y0, 1), '#8a7c62');
    }
    x += letter === 'I' ? 0.2 : letter === ' ' ? 0.3 : 0.44;
  }
}

const urn = (shape, u, v, h, tall) => turned(shape, u, v,
  [[0.12, 0], [0.12, 0.12], [0.26, 0.4], [0.27, 0.6], [0.14, 0.7], [0.2, 0.78], [0.06, 0.95], [0, 1]].map(([r, t]) => [r * tall, h + t * tall]), 8, [STATUE]);

/** Horloge dans son cartouche couronné, entre deux génies ailés et deux masques. */
function clock(shape) {
  const front = side([BAY + 0.1, AXIS - 5], [BAY + 0.1, AXIS + 5]);
  const ring = (radius, out, color, h = 56.55) => {
    for (let i = 0; i < 16; i += 1) {
      const p = [i, i + 1].map((k) => [5 + radius * Math.cos((k * Math.PI) / 8), h + radius * Math.sin((k * Math.PI) / 8)]);
      shape.quad(front(5, h, out), front(...p[0], out), front(...p[1], out), front(5, h, out), color);
    }
  };
  block(shape, front, 1.8, 8.2, TOP, 54.75, 0, STATUE, -0.9);
  blob(shape, [BAY - 0.4, AXIS, 56.5], [0.75, 1.35, 1.85], STATUE, 10);
  ring(1.0, 0.33, TRIM);
  ring(0.8, 0.36, '#3e6f7c');
  ring(0.55, 0.39, '#efece2');
  shape.beam(front(5, 56.55, 0.42), front(5, 56.0, 0.42), 0.08, 0.04, '#26343a');
  shape.beam(front(5, 56.55, 0.42), front(4.6, 56.85, 0.42), 0.08, 0.04, '#26343a');
  // Couronne murale.
  turned(shape, BAY - 0.4, AXIS, [[0.55, 58], [0.42, 58.25], [0.5, 58.3], [0.55, 58.75], [0, 58.76]], 8, [TRIM, STATUE]);
  for (const way of [-1, 1]) {
    const at = (s, h, u = -0.3) => [BAY + u, AXIS + way * s, h];
    limb(shape, at(1.95, 55.8), at(1.8, 57), 0.48, 0.34);
    blob(shape, at(1.7, 57.5), [0.26, 0.27, 0.34]);
    limb(shape, at(2, 55.7, -0.1), at(1.5, 55.2, 0.2), 0.42, 0.3);
    limb(shape, at(2.1, 55.7), at(2.8, 54.9), 0.4, 0.18);
    limb(shape, at(1.8, 56.95), at(1.1, 57.5), 0.17, 0.11);
    blob(shape, at(0.75, 58.05), [0.3, 0.5, 0.25]);
    // Aile déployée, en plumes étagées.
    for (const [s0, h0, s1, h1, wide] of [[1.9, 57.1, 3.7, 58.0, 0.42], [1.95, 56.8, 3.55, 57.55, 0.42], [2, 56.45, 3.2, 57.1, 0.4], [2, 56.1, 2.8, 56.65, 0.36]]) {
      const [u, v, h] = at(s0, h0, -0.65);
      shape.beam([u, h, -v], [u + 0.1, h1, -at(s1, h1)[1]], 0.22, wide, STATUE);
    }
    // Masque de théâtre sur son dé.
    block(shape, front, 5 + way * 3.15 - 0.4, 5 + way * 3.15 + 0.4, TOP, 55.4, 0, TRIM, -0.8);
    blob(shape, at(3.15, 55.85, -0.3), [0.4, 0.38, 0.5]);
  }
}

// ---------- Côtés et arrière ----------

/** Travées courantes : soubassement, arcade vitrée, fenêtre à fronton et jour d'attique. */
function bayRun(shapes, face, s0, s1, centres, top, { arch = 2.15, foot = () => 33, low = [], louvred = false } = {}) {
  const [solid] = shapes;
  const doors = low.map((s) => hole(s, 1.25, foot(s), Math.min(34.6, foot(s) + 2.3)));
  const arches = centres.map((s) => hole(s, arch, 35.05, louvred ? 40 : 39.7, true));
  const windows = centres.map((s) => hole(s, 1.2, 42.4, 45));
  const vents = centres.map((s) => hole(s, 1.35, 47.35, 47.85));
  wall(solid, face, s0, s1, FOOT, SOCLE, BASE, doors, 0.4);
  wall(solid, face, s0, s1, SOCLE, NOBLE, BASE, arches, 0.4);
  wall(solid, face, s0, s1, NOBLE, 46.9, WALL, windows, 0.35);
  wall(solid, face, s0, s1, 46.9, top - 1, WALL, vents, 0.4);
  rustic(solid, face, s0, s1, SOCLE + 0.2, NOBLE - 0.6, arches, 0.28);
  for (const o of doors) fill(shapes, face, o, { deep: 0.4, rows: 1, pane: DOOR, frame: DOOR_LIGHT, bar: 0.05 });
  for (const o of arches) {
    if (louvred) {
      fill(shapes, face, o, { deep: 0.4, columns: 3, rows: 2, pane: LOUVRE, frame: FRAME, bar: 0.04 });
      for (let h = o.low + 0.3; h < o.high - 0.2; h += 0.3) {
        const half = Math.sqrt(Math.max(0, (o.wide / 2) ** 2 - Math.max(0, h - spring(o)) ** 2));
        rect(solid, face, o.s - half, o.s + half, h, h + 0.13, FRAME, -0.36);
      }
    } else fill(shapes, face, o, { deep: 0.4, columns: 3, rows: 2 });
    archivolt(solid, face, o, 0.28, 0.12, WALL);
    block(solid, face, o.s - 0.32, o.s + 0.32, o.high - 0.1, o.high + 0.75, 0.26, STATUE);
  }
  for (const o of windows) {
    fill(shapes, face, o, { deep: 0.35 });
    casing(solid, face, o);
  }
  for (const o of vents) rect(solid, face, o.s - 0.7, o.s + 0.7, o.low, o.high, '#5d564a', -0.35);
}

/** Retours d'un pavillon sur le mur en retrait. */
function returns(shape, face, top, deep = JUT + 0.05) {
  const { long } = face;
  for (const [low, high, color] of [[FOOT, NOBLE, BASE], [NOBLE, top, WALL]]) {
    shape.quad(face(0, low, -deep), face(0, low), face(0, high), face(0, high, -deep), color);
    shape.quad(face(long, low), face(long, low, -deep), face(long, high, -deep), face(long, high), color);
  }
}

/** Pavillon latéral ou d'angle : soubassement, bossages et chaînes ; les baies viennent en plus. */
function tower(solid, face, top, { ground: gate, first, second }, deep = 0.45) {
  const long = face.long;
  const lower = [gate, first].filter(Boolean);
  wall(solid, face, 0, long, FOOT, NOBLE, BASE, lower, deep);
  rustic(solid, face, 0, long, SOCLE + 0.2, NOBLE - 0.6, lower, 0.4);
  wall(solid, face, 0, long, NOBLE, top - 1, WALL, [second], 0.4);
  quoins(solid, face, 0.05, long - 0.05, 42.2, top - 1.6);
  returns(solid, face, top - 1);
}

/** Façade latérale ; `line(u)` donne v, `way` vaut 1 au nord-ouest et −1 au sud-est. */
function flank(shapes, line, way) {
  const [solid] = shapes;
  const between = (a, b, out = 0) => {
    const ends = [[a, line(a) + way * out], [b, line(b) + way * out]];
    return side(...(way > 0 ? ends.reverse() : ends));
  };
  const place = (face, u) => ((way > 0 ? face.to - u : u - face.from) * face.long) / (face.to - face.from);
  const stretch = (a, b, out) => Object.assign(between(a, b, out), { from: a, to: b });

  const corner = REAR + REAR_CORNER;
  for (const [a, b, first, count] of [[corner, MIDDLE[0], 2.55, 5], [MIDDLE[1], WING, 2.35, 5]]) {
    const face = stretch(a, b);
    const pitch = (b - a - 2 * first) / (count - 1);
    const spots = Array.from({ length: count }, (_, i) => a + first + i * pitch);
    bayRun(shapes, face, 0, face.long, spots.map((u) => place(face, u)), WING_TOP, {
      foot: (s) => ground(way > 0 ? b - s : a + s) - 0.1,
      low: spots.filter((_, i) => i % 2 === 1).map((u) => place(face, u)),
    });
    const ends = [[a, line(a)], [b, line(b)]];
    if (way > 0) ends.reverse();
    moulding(solid, ends, cornice(WING_TOP, 0.75), TRIM);
    moulding(solid, ends, string(NOBLE + 0.35, 0.3), TRIM);
    moulding(solid, ends, string(SOCLE + 0.1, 0.22, 0.35), TRIM);
    brackets(solid, face, 0, face.long, WING_TOP, 0.75, 0.95);
  }

  // Pavillon central : porte cintrée sous fronton, haute fenêtre, attique.
  const mid = stretch(...MIDDLE, JUT);
  const centre = mid.long / 2;
  const gate = hole(centre, 2.1, ground(1) - 0.05, 37.3, true);
  const high = hole(centre, 1.6, 42.6, 45.7);
  tower(solid, mid, GABLE_TOP, { ground: gate, second: high });
  fill(shapes, mid, gate, { rows: 2, pane: DOOR, frame: DOOR_LIGHT, bar: 0.06 });
  fill(shapes, mid, high, { deep: 0.4 });
  archivolt(solid, mid, gate, 0.35, 0.15);
  block(solid, mid, centre - 1.9, centre + 1.9, 37.8, 38.1, 0.6, TRIM);
  gable(solid, mid, centre - 1.9, centre + 1.9, 38.1, 39.1, 0.55, WALL);
  block(solid, mid, centre - 2, centre + 2, 39.7, 40.5, 0.1, TRIM);
  casing(solid, mid, high, true);

  // Pavillon de façade, sur le côté : fenêtre à balcon sous un médaillon.
  const wing = stretch(WING, FRONT, JUT);
  const axis = wing.long / 2;
  const small = hole(axis, 1.5, 36, 38.6, true);
  const large = hole(axis, 2.3, 43.7, 46.5);
  tower(solid, wing, TOP, { first: small, second: large });
  fill(shapes, wing, small, {});
  fill(shapes, wing, large, { deep: 0.4, columns: 4, rows: 2 });
  archivolt(solid, wing, small, 0.3, 0.14);
  block(solid, wing, axis - 2.3, axis + 2.3, 42.3, 42.6, 0.9, TRIM);
  balustrade(solid, wing, axis - 2.2, axis + 2.2, 42.6, 43.6, 0.7);
  for (const s of [-1.9, 1.5]) block(solid, wing, axis + s, axis + s + 0.4, 41.2, 42.3, 0.65, TRIM);
  for (const s of [-1.6, 1.6]) block(solid, wing, axis + s - 0.28, axis + s + 0.28, 43.6, 47.1, 0.28, TRIM);
  block(solid, wing, axis - 2.1, axis + 2.1, 47.1, 47.5, 0.5, TRIM);
  const [mu, , mz] = wing(axis, 0, 0.1);
  blob(solid, [mu, -mz, 48.5], [0.75, 0.3, 0.8], STATUE, 10);
  gable(solid, wing, axis - 1.8, axis + 1.8, 49.3, 50.2, 0.5, WALL);

  // Pavillon d'angle, sur le côté : deux rangs de fenêtres étroites.
  const back = stretch(REAR, corner, JUT);
  returns(solid, back, REAR_TOP - 1);
  const spots = [back.long * 0.33, back.long * 0.67];
  wall(solid, back, 0, back.long, FOOT, NOBLE, BASE, spots.map((s) => hole(s, 1.1, 36.2, 38.4)));
  wall(solid, back, 0, back.long, NOBLE, REAR_TOP - 1, WALL, spots.map((s) => hole(s, 1.2, 42.4, 45)), 0.4);
  rustic(solid, back, 0, back.long, SOCLE + 0.2, NOBLE - 0.6, spots.map((s) => hole(s, 1.1, 36.2, 38.4)));
  quoins(solid, back, 0.05, back.long - 0.05, 42.2, REAR_TOP - 1.6);
  for (const s of spots) {
    fill(shapes, back, hole(s, 1.1, 36.2, 38.4));
    fill(shapes, back, hole(s, 1.2, 42.4, 45), { deep: 0.4 });
    casing(solid, back, hole(s, 1.2, 42.4, 45));
  }
  // Son couronnement, retourné vers les combles.
  {
    const [a, b] = MIDDLE;
    const top = GABLE_TOP;
    const inner = line(a) - way;
    const deck = [[a, line(a) + way * JUT, top], [b, line(b) + way * JUT, top], [b, line(b) - way, top], [a, inner, top]];
    const path = [[a, inner], [a, line(a) + way * JUT], [b, line(b) + way * JUT], [b, line(b) - way]];
    if (way > 0) path.reverse();
    curtain(solid, path.map((p) => [...p, top - 1]), WING_TOP - 2, WALL);
    moulding(solid, path, cornice(top, 0.8), TRIM);
    moulding(solid, path, string(NOBLE + 0.35, 0.3), TRIM);
    roof(solid, way < 0 ? deck : deck.reverse(), TRIM);
    rect(solid, side(...(way > 0 ? [[a, inner], [b, line(b) - way]] : [[b, line(b) - way], [a, inner]])), 0, b - a, WING_TOP, top, WALL);
  }
}

function rearFront(shapes) {
  const [solid] = shapes;
  const [left, right] = [north(REAR) - 8.3, south(REAR) + 8.3];
  const face = side([REAR + JUT, left], [REAR + JUT, right]);
  const middle = face.long / 2;
  const spots = [-2, -1, 0, 1, 2].map((i) => middle + i * 5.2);
  bayRun(shapes, face, 0, face.long, spots, WING_TOP, { arch: 2.7, foot: () => 31.7, low: spots.slice(1, 4), louvred: true });
  const ends = [[REAR + JUT, left], [REAR + JUT, right]];
  moulding(solid, ends, cornice(WING_TOP, 0.75), TRIM);
  moulding(solid, ends, string(NOBLE + 0.35, 0.3), TRIM);
  moulding(solid, ends, string(SOCLE + 0.1, 0.4, 0.35), TRIM);
  brackets(solid, face, 0, face.long, WING_TOP, 0.75, 0.95);
  for (const [a, b] of [[north(REAR) + JUT, left], [right, south(REAR) - JUT]]) {
    const corner = side([REAR, a], [REAR, b]);
    const s = corner.long / 2;
    const [gate, high] = [hole(s, 1.9, 31.3, 36), hole(s, 1.2, 43.3, 45.6)];
    tower(solid, corner, REAR_TOP, { ground: gate, second: high });
    fill(shapes, corner, gate, { rows: 2, pane: DOOR, frame: DOOR_LIGHT, bar: 0.06 });
    fill(shapes, corner, high, { deep: 0.4 });
    casing(solid, corner, high, true);
    // Porche à colonnes sous fronton, et balcon.
    block(solid, corner, s - 2.9, s + 2.9, 30, 32.3, 1.1, SHADE);
    for (const t of [-2.35, -1.55, 1.55, 2.35]) {
      const [u, , z] = corner(s + t, 0, 0.6);
      turned(solid, u, -z, [[0.42, 32.3], [0.42, 32.6], [0.34, 32.7], [0.3, 36.7], [0.44, 37]], 10, [TRIM, WALL]);
    }
    block(solid, corner, s - 2.8, s + 2.8, 37, 38, 1, WALL);
    block(solid, corner, s - 3.1, s + 3.1, 38, 38.3, 1.35, TRIM);
    gable(solid, corner, s - 3.1, s + 3.1, 38.3, 39.9, 1.3, WALL);
    block(solid, corner, s - 2.1, s + 2.1, 42.2, 42.45, 0.95, TRIM);
    balustrade(solid, corner, s - 2, s + 2, 42.45, 43.3, 0.75);
    for (const t of [-1.7, 1.3]) block(solid, corner, s + t, s + t + 0.4, 41.1, 42.2, 0.7, TRIM);
  }
  // Corniche et bandeau des pavillons d'angle, retournés sur les côtés.
  const end = REAR + REAR_CORNER;
  for (const path of [
    [[end, north(end) - 0.5], [end, north(end) + JUT], [REAR, north(REAR) + JUT], [REAR, left], [REAR + 1.4, left]],
    [[REAR + 1.4, right], [REAR, right], [REAR, south(REAR) - JUT], [end, south(end) - JUT], [end, south(end) + 0.5]],
  ]) {
    curtain(solid, path.map((p) => [...p, REAR_TOP - 1]), REAR_TOP - 3, WALL);
    moulding(solid, path, cornice(REAR_TOP, 0.8), TRIM);
    moulding(solid, path, string(NOBLE + 0.35, 0.3), TRIM);
    moulding(solid, path, string(SOCLE + 0.1, 0.25, 0.35), TRIM);
  }
}

// ---------- Toitures ----------

function roofs(solid, zinc) {
  // Combles des côtés et de l'arrière, au pied du grand volume.
  const eave = 0.6;
  const S = (u) => south(u) - eave;
  const N = (u) => north(u) + eave;
  const [tallS, tallN] = [(u) => -16.0 + 0.099 * u, (u) => 15.95 - 0.077 * u]; // murs du grand volume
  const [back, bend, foot] = [REAR - eave, -32, 53.4];
  const low = WING_TOP;
  roof(zinc, [[bend, -18.9, 53.1], [back, S(REAR), low], [WING, S(WING), low], [WING, tallS(WING), foot]]);
  roof(zinc, [[bend, -18.9, 53.1], [WING, tallS(WING), foot], [-26, tallS(-26), 54]]);
  roof(zinc, [[bend, 18.6, 53.1], [WING, N(WING), low], [back, N(REAR), low]]);
  roof(zinc, [[bend, 18.6, 53.1], [-26, tallN(-26), 54], [WING, tallN(WING), foot], [WING, N(WING), low]]);
  roof(zinc, [[back, S(REAR), low], [bend, -18.9, 53.1], [bend, 18.6, 53.1], [back, N(REAR), low]], ZINC_DARK);
  roof(zinc, [[bend, -18.9, 53.1], [-26, tallS(-26), 54], [-26, tallN(-26), 54], [bend, 18.6, 53.1]]);

  // Cage de scène, puis salle, dont le toit finit en croupe devant le foyer.
  const slope = 0.4;
  const [stage, wallU, hip, seam] = [-25.8, -9, 2.5, 14.6];
  const ridge = [63.9, 62.9];
  const edge = (line, u, top) => [u, line(u), top - slope * Math.abs(line(u))];
  const pitched = (a, b, top) => {
    roof(zinc, [[a, 0, top], edge(tallS, a, top), edge(tallS, b, top), [b, 0, top]]);
    roof(zinc, [[b, 0, top], edge(tallN, b, top), edge(tallN, a, top), [a, 0, top]]);
  };
  pitched(stage, wallU, ridge[0]);
  pitched(wallU, hip, ridge[1]);
  const drop = 58.6;
  const [hs, hn] = [[seam, -10.7, drop], [seam, 10.7, drop]];
  roof(zinc, [[hip, 0, ridge[1]], edge(tallS, hip, ridge[1]), edge(tallS, seam, ridge[1]), hs]);
  roof(zinc, [[hip, 0, ridge[1]], hn, edge(tallN, seam, ridge[1]), edge(tallN, hip, ridge[1])]);
  roof(zinc, [[hip, 0, ridge[1]], hs, hn], ZINC_DARK);
  curtain(solid, [edge(tallS, stage, ridge[0]), edge(tallS, wallU, ridge[0])], 52.5, WALL);
  curtain(solid, [edge(tallS, wallU, ridge[1]), edge(tallS, seam, ridge[1])], 52.5, WALL);
  curtain(solid, [edge(tallN, seam, ridge[1]), edge(tallN, wallU, ridge[1])], 52.5, WALL);
  curtain(solid, [edge(tallN, wallU, ridge[0]), edge(tallN, stage, ridge[0])], 52.5, WALL);
  curtain(solid, [edge(tallN, stage, ridge[0]), [stage, 0, ridge[0]], edge(tallS, stage, ridge[0])], 52.5, WALL);
  curtain(solid, [edge(tallS, wallU, ridge[0]), [wallU, 0, ridge[0]], edge(tallN, wallU, ridge[0])], 55, ZINC_DARK);
  // Murs coupe-feu, en légère surépaisseur.
  for (const [u, top, wide] of [[stage + 0.4, ridge[0], 0.8], [wallU, ridge[0], 1]]) {
    for (const line of [tallS, tallN]) {
      const [, v, h] = edge(line, u, top);
      solid.beam([u, top + 0.05, 0], [u, h + 0.05, -v], wide, 0.5, TRIM);
    }
  }
  // Verrière de la scène et lanterneau de la salle.
  for (const way of [-1, 1]) {
    const ring = [[-20, 0, 64.35], [-20, way * 5.5, 62.15], [-14, way * 5.5, 62.15], [-14, 0, 64.35]];
    roof(zinc, way < 0 ? ring : ring.reverse(), '#dde4e8');
    curtain(zinc, (way < 0 ? [[-20, -5.5, 62.15], [-14, -5.5, 62.15]] : [[-14, 5.5, 62.15], [-20, 5.5, 62.15]]), 61, LEAD);
  }
  curtain(zinc, [[-20, 5.5, 62.15], [-20, 0, 64.35], [-20, -5.5, 62.15]], 61, LEAD);
  curtain(zinc, [[-14, -5.5, 62.15], [-14, 0, 64.35], [-14, 5.5, 62.15]], 61, LEAD);
  tent(zinc, zinc, [-1.2, 4.6], [-3.2, 2.9], 60.5, 64.3, 65.9, LEAD);

  // Foyer : volume plus large que haut, en croupe des quatre côtés.
  const [f0, f1, side_] = [seam, 29.7, 13.9];
  const [a, b, c, d] = [[f0, -side_, 58.4], [f1, -side_, 59.4], [f1, side_ + 0.2, 59.4], [f0, side_ + 0.2, 58.4]];
  const [r0, r1] = [[22.6, -6.4, 62.9], [22.6, 6.6, 62.9]];
  roof(zinc, [r0, a, b]);
  roof(zinc, [r0, b, c, r1]);
  roof(zinc, [r1, c, d]);
  roof(zinc, [r1, d, a, r0], ZINC_DARK);
  curtain(solid, [a, b, c, d], 52.5, WALL);
  curtain(solid, [d, a], 55, WALL);
  moulding(solid, [[f0, -side_], [f1, -side_], [f1, side_ + 0.2], [f0, side_ + 0.2]], [[0, 58.6], [0.3, 58.9], [0.45, 59.3], [0.45, 59.45], [0, 59.5]], TRIM);
  const attic = side([f1, -side_], [f1, side_ + 0.2]);
  for (const way of [-1, 1]) {
    const s = side_ + AXIS + way * 5.4;
    block(solid, attic, s - 1.5, s + 1.5, 55, 59.3, 0.3, WALL);
    gable(solid, attic, s - 1.9, s + 1.9, 59.3, 60.3, 0.5, TRIM);
  }

  // Terrasse derrière le parapet, avec sa verrière, et toits des deux pavillons.
  const [v0, v1] = [AXIS - BAY_HALF, AXIS + BAY_HALF];
  roof(zinc, [[f1, v0 - 2, 55.1], [BAY - 0.3, v0 - 2, 54.25], [BAY - 0.3, v1 + 1.5, 54.25], [f1, v1 + 1.5, 55.1]]);
  tent(zinc, zinc, [30.6, 33.7], [-3.7, 5.3], 54.8, 56.2, 56.45, '#e9edee');
  for (const [inner, line, way] of [[v0, S, -1], [v1, N, 1]]) {
    const out = [line(WING), line(FRONT)];
    const [cu, cv, top] = [32.2, (inner + line(32)) / 2, 55.4];
    const h = TOP + 0.02;
    const ring = [[WING - 0.5, out[0], h], [FRONT + 0.5, out[1], h], [FRONT + 0.5, inner, h], [WING - 0.5, inner, h]];
    if (way > 0) ring.reverse();
    ring.forEach((p, i) => roof(zinc, [[cu, cv, top], p, ring[(i + 1) % 4]], '#d9d6cc'));
    const lip = [[WING, line(WING) - way * 0.4], [WING, inner]];
    if (way < 0) lip.reverse();
    curtain(solid, lip.map((p) => [...p, TOP]), 50, WALL);
    moulding(solid, lip, cornice(TOP, 0.6), TRIM);
  }
}

/** Édicule à toit en pavillon. */
function tent(shape, cap, [u0, u1], [v0, v1], low, high, top, color) {
  const ring = [[u0, v0, high], [u1, v0, high], [u1, v1, high], [u0, v1, high]];
  curtain(shape, [...ring, ring[0]], low, color);
  ring.forEach((p, i) => roof(cap, [[(u0 + u1) / 2, (v0 + v1) / 2, top], p, ring[(i + 1) % 4]], color));
}

// ---------- Parvis ----------

/** Perron à quatre marches, en rectangle arrondi du côté de la place. */
function parvis(solid) {
  const ring = (grow) => {
    const [end, half, r] = [48.6 + grow, 9.1 + grow, 3.5 + grow];
    const points = [[FRONT, AXIS - half]];
    for (const [cu, cv, from] of [[end - r, AXIS - half + r, -90], [end - r, AXIS + half - r, 0]]) {
      for (let i = 0; i <= 6; i += 1) {
        const a = ((from + i * 15) * Math.PI) / 180;
        points.push([cu + r * Math.cos(a), cv + r * Math.sin(a)]);
      }
    }
    return [...points, [FRONT, AXIS + half]];
  };
  for (let i = 0; i < 4; i += 1) {
    const [line, h] = [ring(i * 0.36), PORCH - i * 0.17];
    curtain(solid, line.map((p) => [...p, h]), 33, SHADE);
    const within = i ? ring((i - 1) * 0.36) : line.map(([u]) => [u, AXIS]);
    for (let k = 1; k < line.length; k += 1) roof(solid, [[...within[k - 1], h], [...line[k - 1], h], [...line[k], h], [...within[k], h]], '#cdc5b4');
  }
  // Candélabres à cinq lanternes.
  for (const [u, v, h] of [[41.5, -13.5, 33.5], [41.5, 14.3, 34.1]]) {
    turned(solid, u, v, [[0.6, h - 0.5], [0.55, h + 0.5], [0.25, h + 0.9], [0.12, h + 1.4], [0.09, h + 6.2], [0, h + 6.3]], 8, [IRON]);
    for (const [du, dv, up] of [[0, 0, 0.7], [0.9, 0, 0], [-0.9, 0, 0], [0, 0.9, 0], [0, -0.9, 0]]) {
      if (du || dv) solid.beam([u, h + 5.3, -v], [u + du, h + 5.7, -v - dv], 0.08, 0.08, IRON);
      turned(solid, u + du, v + dv, [[0.1, h + 5.7 + up], [0.24, h + 6.25 + up], [0, h + 6.6 + up]], 6, ['#f3e7c4']);
    }
  }
}

export function build() {
  const group = new THREE.Group();
  const solid = new Facets({ stone: true, glow: 0.3 });
  const light = new Facets({ glow: 0.8 });
  const zinc = new Facets({ glow: 0.05 });
  const shapes = [solid, light];
  groundFloor(shapes);
  nobleFloor(shapes);
  crowning(shapes);
  flank(shapes, south, -1);
  flank(shapes, north, 1);
  rearFront(shapes);
  roofs(solid, zinc);
  parvis(solid);
  group.add(solid.mesh(), light.mesh(), zinc.mesh());
  return group;
}
