// Hôtel de ville de Montpellier (Jean Nouvel et François Fontès, 2011). Plan, toiture et patios mesurés sur le
// LiDAR HD de l'IGN ; étages, façades et passages relevés sur photos.
// Repère : u de la place Georges-Frêche vers le parc (sud-est), v vers le bassin (nord-est), h altitude ; en mètres.
import * as THREE from '../vendor/three/three.module.min.js';
import { Facets, panel } from './monuments.js';

// Emprise et altitudes.
const NORTH = -47.5;
const SOUTH = 44;
const EAST = 25.2;
const WEST = -25.7;
const STRIP = 12; // demi-largeur de la travée centrale, celle des patios
const SQUARE = 16.3; // place Georges-Frêche
const GARDEN = 23.5; // terrasse haute, à l'ouest et au sud
const LAKE = 10.25;
const ROOF = 54.8;
const PARAPET = 55.9;
const STOREY = 3.8;
const FLOORS = [28.2, 32, 35.8, 39.6, 43.4, 47.2, 51]; // planchers des étages courants
const FIRST = FLOORS[0];
const TERRACE = 37.1; // sol du patio nord
const BRIDGE = 43.4; // sous-face des deux ponts
const EAST_SOFFIT = 35.8; // sous-face de l'aile est, au-dessus du bassin

// Travée centrale, du nord au sud.
const NORTH_BLOCK = -27.5; // fin du bloc nord
const MIDDLE = [-18, 4.5]; // pont du milieu
const SOUTH_BRIDGE = 21.5; // début du pont sud
const SHORE = 0; // façade du socle sur l'eau
const STEP = -7; // retrait du socle au-dessus de 31,9 m
const LEDGE = 32; // balcon du socle
const PORCH = -42.5; // vitrage de l'entrée, en retrait sur la place
const HALL = 8.5; // demi-largeur du hall traversant
const HALL_TOP = 22;
const TOWER = 34; // cage d'escalier à claire-voie, à l'angle du bassin
const GALLERY = 42; // vitrage sud, derrière les coursives

const DARK = '#363c4b';
const FRAME = '#8d96a3';
const STEEL = '#b9bec4';
const MESH = '#465270';
const ROOFING = '#c9c4b8';
const BLUES = ['#3b4256', '#414a62', '#46506b', '#3a3f52', '#4a5878', '#454a72'];
const LOW_BLUES = ['#4c6080', '#587396', '#46566f', '#6583a3', '#414d66', '#7690ab'];
const METALS = ['#cfd0d0', '#bcbdbd', '#dcddde', '#a5a39f', '#c4beb3', '#93918e', '#c8cacc'];
const BRONZES = ['#cfcbc3', '#b3b0aa', '#dedad2', '#a19e99', '#c6c2ba'];
const PANES = ['#3d4655', '#46505f', '#38404e', '#525d6b', '#8b9298', '#a3a7a9'];
const CLEAR = ['#5f7380', '#6d828f', '#566975', '#8999a1', '#a3aeb2'];
const WOOD = '#aea190';
const LOUVRE = '#4555bd';

/** Tirages au sort toujours identiques. */
function dice(seed) {
  let state = seed;
  return () => {
    state = (state * 48271) % 2147483647;
    return state / 2147483647;
  };
}
const chance = dice(2011);
const pick = (list) => list[Math.floor(chance() * list.length)];

/** Mur le long de u, puis le long de v : (abscisse, altitude, saillie) → point. */
const alongU = (v, out) => (s, h, d = 0) => [s, h, -(v + out * d)];
const alongV = (u, out) => (s, h, d = 0) => [u + out * d, h, -s];
/** Plan horizontal : (u, v) → point. */
const flat = (h) => (u, v) => [u, h, -v];

const rect = (shape, face, s0, s1, h0, h1, color, d = 0) =>
  shape.quad(face(s0, h0, d), face(s1, h0, d), face(s1, h1, d), face(s0, h1, d), color);

function box(shape, [u0, u1], [v0, v1], [h0, h1], color, top = color) {
  for (const v of [v0, v1]) rect(shape, alongU(v, 1), u0, u1, h0, h1, color);
  for (const u of [u0, u1]) rect(shape, alongV(u, 1), v0, v1, h0, h1, color);
  for (const h of [h0, h1]) rect(shape, flat(h), u0, u1, v0, v1, h === h1 ? top : color);
}

/** Cassettes d'aluminium de teintes mêlées, en rangs de hauteur `course`. */
function cladding(shape, face, s0, s1, h0, h1, { tones, course, length }) {
  if (h1 - h0 < 0.02) return;
  const rows = Math.max(1, Math.round((h1 - h0) / course));
  const tall = (h1 - h0) / rows;
  for (let row = 0; row < rows; row += 1) {
    const low = h0 + row * tall;
    for (let s = s0; s < s1;) {
      let end = s + length * (0.5 + 1.2 * chance());
      if (s1 - end < length * 0.4) end = s1;
      rect(shape, face, s, end, low, low + tall, pick(tones(low)));
      s = end;
    }
  }
}

const METAL = { tones: () => METALS, course: 0.8, length: 1.9 };
const BRONZE = { tones: () => BRONZES, course: 1.6, length: 3.2 };
/** Bardage extérieur : plus clair et plus bleu vers le bas. */
const BLUE = { tones: (h) => (chance() < (42 - h) / 16 ? LOW_BLUES : BLUES), course: 0.55, length: 5 };

/** Étages percés d'un rang de fenêtres en retrait ; `missing` : part de travées pleines. */
function storeys(shapes, face, s0, s1, h0, h1, skin, { step = 1.45, wide = 1.05, missing = 0 } = {}) {
  const [solid, light] = shapes;
  let low = h0;
  for (const floor of FLOORS) {
    const [sill, head] = [floor + 1.05, floor + 2.65];
    if (sill < h0 || head > h1) continue;
    cladding(solid, face, s0, s1, low, sill, skin);
    rect(solid, face, s0, s1, sill - 0.4, head + 0.4, DARK, -0.35);
    const count = Math.max(1, Math.floor((s1 - s0 - 0.6) / step));
    const first = s0 + (s1 - s0 - count * step) / 2;
    let edge = s0;
    let blind = false;
    for (let i = 0; i < count; i += 1) {
      if (i % 3 === 0) blind = chance() < missing;
      if (blind) continue;
      const left = first + i * step + (step - wide) / 2;
      rect(solid, face, edge, left, sill, head, pick(skin.tones(sill)));
      rect(light, face, left, left + wide, sill, head, pick(PANES), -0.3);
      edge = left + wide;
    }
    rect(solid, face, edge, s1, sill, head, pick(skin.tones(sill)));
    low = head;
  }
  cladding(solid, face, s0, s1, low, h1, skin);
}

/** Paroi vitrée à trame irrégulière. */
function glazing([solid, light], face, s0, s1, h0, h1, { step = 1.6, rows = 3, tones = CLEAR, open = false } = {}) {
  const count = Math.max(1, Math.round(Math.abs(s1 - s0) / step));
  const wide = (s1 - s0) / count;
  const tall = (h1 - h0) / rows;
  for (let i = 0; i < count && !open; i += 1) {
    for (let j = 0; j < rows; j += 1) rect(light, face, s0 + i * wide, s0 + (i + 1) * wide, h0 + j * tall, h0 + (j + 1) * tall, pick(tones));
  }
  for (let i = 0; i <= count; i += 1) solid.beam(face(s0 + i * wide, h0, 0.08), face(s0 + i * wide, h1, 0.08), 0.1, 0.16, STEEL);
  for (let j = 0; j <= rows; j += 1) solid.beam(face(s0, h0 + j * tall, 0.08), face(s1, h0 + j * tall, 0.08), 0.1, 0.1, STEEL);
}

/** Claire-voie de lames horizontales. */
function slats(shape, face, s0, s1, h0, h1, { step = 0.6, tall = 0.28, color = MESH } = {}) {
  for (let h = h0; h < h1 - tall; h += step) rect(shape, face, s0, s1, h, h + tall, color);
}

/** Volées d'escalier en zigzag, avec leurs paliers. */
function stairs(shape, face, s0, s1, floors, depth) {
  floors.slice(0, -1).forEach((floor, i) => {
    const [a, b] = i % 2 ? [s1 - 0.8, s0 + 0.8] : [s0 + 0.8, s1 - 0.8];
    shape.beam(face(a, floor, -depth), face(b, floors[i + 1], -depth), 1.3, 0.35, FRAME);
  });
}

function rail(shape, from, to) {
  const lift = (p, h) => [p[0], p[1] + h, p[2]];
  for (const h of [0.55, 1.1]) shape.beam(lift(from, h), lift(to, h), 0.06, 0.06, STEEL);
  const count = Math.max(1, Math.round(Math.hypot(to[0] - from[0], to[2] - from[2]) / 2.5));
  for (let i = 0; i <= count; i += 1) {
    const p = from.map((x, k) => x + ((to[k] - x) * i) / count);
    shape.beam(p, lift(p, 1.1), 0.06, 0.06, STEEL);
  }
}

/** Façade du bassin : aile suspendue, grande grille bleue, puis fenêtres éparses. */
function eastSide(shapes) {
  const [solid] = shapes;
  const face = alongU(EAST, 1);
  const corner = TOWER + 6;
  const [grille, end] = [-24.5, 2.4];
  storeys(shapes, face, end, corner, EAST_SOFFIT, FLOORS[6], BLUE, { missing: 0.08 });
  storeys(shapes, face, NORTH, grille, GARDEN - 8, FLOORS[6], BLUE, { missing: 0.4 });
  // Dernier étage : bandeau de hautes fenêtres.
  glazing(shapes, face, NORTH, corner, FLOORS[6], ROOF - 1.4, { step: 1.5, rows: 1, tones: PANES });
  cladding(solid, face, NORTH, SOUTH, ROOF - 1.4, PARAPET - 0.4, { ...BLUE, tones: () => BLUES.slice(0, 4) });
  glazing(shapes, face, grille, end, FIRST, FLOORS[6], { step: 2.4, rows: 6, tones: PANES });
  glazing(shapes, face, grille, -2, GARDEN, FIRST, { step: 2.4, rows: 2 });
  cladding(solid, face, grille, SHORE, GARDEN - 12, GARDEN, METAL);
  for (let h = 27.5; h < 50; h += 0.45) solid.quad(face(grille, h, 1.6), face(end, h, 1.6), face(end, h + 0.34, 1.3), face(grille, h + 0.34, 1.3), LOUVRE);
  for (let i = 0; i <= 8; i += 1) {
    const s = grille + ((end - grille) * i) / 8;
    solid.beam(face(s, 27.5, 1.2), face(s, 50, 1.2), 0.18, 0.18, LOUVRE);
  }
}

/** Façade du parc : bardage bleu, deux cages d'escalier en creux et passage couvert vers le patio. */
function westSide(shapes) {
  const [solid] = shapes;
  const face = alongU(WEST, -1);
  const wells = [[-27, -20], [24.5, 31]];
  const base = 14;
  let start = NORTH;
  for (const [a, b] of [...wells, [GALLERY, null]]) {
    storeys(shapes, face, start, a, FIRST, ROOF, BLUE, { missing: 0.3 });
    start = b;
  }
  for (const [a, b] of wells) {
    rect(solid, face, a, b, base, ROOF, DARK, -3.2);
    for (const s of [a, b]) rect(solid, alongV(s, 1), WEST, WEST + 3.2, base, ROOF, DARK);
    slats(solid, face, a, b, GARDEN, ROOF, { step: 0.75, tall: 0.2 });
    stairs(solid, face, a, b, [GARDEN, ...FLOORS, ROOF], 1.6);
    solid.beam(face((a + b) / 2, base, 0), face((a + b) / 2, ROOF, 0), 0.25, 0.25, MESH);
  }
  cladding(solid, face, NORTH, SOUTH, ROOF, PARAPET - 0.4, BLUE);
  // Rez-de-chaussée.
  const [open, shut] = PASSAGE;
  cladding(solid, face, NORTH, wells[0][0], base, FIRST, BLUE);
  cladding(solid, face, wells[0][1], open, base, FIRST, BLUE);
  cladding(solid, face, open, wells[1][0], base, GARDEN, BLUE);
  glazing(shapes, face, shut, wells[1][0], GARDEN, FIRST);
  cladding(solid, face, wells[1][1], SOUTH, base, FIRST, BLUE);
  // Lames d'angle, devant les coursives sud.
  slats(solid, face, GALLERY, SOUTH, FIRST, ROOF);
}

const PASSAGE = [-6, 20]; // passage sous l'aile ouest

/** Dessous de l'aile ouest : passage ouvert, poteaux, terrasses en gradins sur l'eau. */
function westBase(shapes) {
  const [solid] = shapes;
  const [open, shut] = PASSAGE;
  const water = -8; // nu du mur sur l'eau
  cladding(solid, flat(FIRST), open, shut, WEST, -STRIP, BRONZE);
  cladding(solid, alongV(open, 1), WEST, -STRIP, GARDEN, FIRST, METAL);
  glazing(shapes, alongV(shut, -1), WEST, -STRIP, GARDEN, FIRST);
  for (const u of [2, 11]) for (const v of [WEST + 1.5, -STRIP - 1]) solid.beam([u, GARDEN - 0.5, -v], [u, FIRST, -v], 0.7, 0.7, STEEL);
  glazing(shapes, alongU(-STRIP, 1), shut, GALLERY, GARDEN, FIRST);
  // Terrasse haute, puis promenade basse le long des salles vitrées.
  box(solid, [open, GALLERY], [WEST, water], [GARDEN - 0.9, GARDEN], METALS[0], WOOD);
  rail(solid, [SHORE, GARDEN, -water], [GALLERY, GARDEN, -water]);
  glazing(shapes, alongU(-STRIP, 1), SHORE, 36, SQUARE, GARDEN - 0.9);
  rect(solid, flat(SQUARE), SHORE, 36, -STRIP, water, WOOD);
  cladding(solid, alongU(water, 1), SHORE, 36, LAKE - 2, SQUARE, METAL);
  rail(solid, [SHORE, SQUARE, -water], [36, SQUARE, -water]);
}

/** Façade de la place : double peau vitrée, grande loge bleue et hall traversant. */
function northSide(shapes) {
  const [solid, light] = shapes;
  const face = alongV(NORTH, -1);
  const loge = EAST_SOFFIT;
  const skin = (s0, s1, h0, h1) => {
    const count = Math.round((s1 - s0) / 1.7);
    const wide = (s1 - s0) / count;
    const levels = Math.round((h1 - h0) / STOREY);
    const tall = (h1 - h0) / levels;
    for (let level = 0; level < levels; level += 1) {
      const [h, top] = [h0 + level * tall, h0 + (level + 1) * tall];
      for (let i = 0; i < count; i += 1) {
        const tones = h < loge ? CLEAR.slice(0, 3) : PANES;
        rect(light, face, s0 + i * wide, s0 + (i + 1) * wide, h + 0.9, top, pick(tones), -1.4);
      }
      rect(solid, face, s0, s1, h, h + 0.9, pick(BLUES), -1.4);
      rect(solid, face, s0, s1, h + 0.05, h + 0.35, MESH);
    }
    slats(solid, face, s0, s1, h0, h1, { step: 0.95, tall: 0.16 });
    for (let i = 0; i <= count; i += 2) solid.beam(face(s0 + i * wide, h0), face(s0 + i * wide, h1), 0.12, 0.2, MESH);
  };
  skin(WEST, EAST, loge, ROOF);
  skin(WEST, -STRIP, SQUARE, loge);
  skin(STRIP, EAST, SQUARE, loge);
  cladding(solid, face, WEST, EAST, ROOF, PARAPET, BLUE);
  // Retour de la double peau sur les côtés et en tête.
  for (const v of [WEST, EAST]) rect(solid, alongU(v, 1), NORTH, NORTH + 1.4, SQUARE - 2, PARAPET, MESH);

  // Loge de la salle du conseil, vitrée de bleu violet, au-dessus du porche.
  const back = alongV(PORCH, -1);
  glazing(shapes, back, -STRIP, STRIP, 25.4, loge, { step: 2, rows: 4, tones: ['#4340a0', '#3a3a94', '#4c4ab0', '#34348a'] });
  rect(solid, back, -STRIP, STRIP, HALL_TOP, 25.4, DARK);
  for (const v of [-STRIP, STRIP]) rect(solid, alongU(v, 1), NORTH, PORCH, SQUARE - 1, loge, '#2f3c74');
  for (const h of [loge, HALL_TOP]) rect(solid, flat(h), NORTH, PORCH, -STRIP, STRIP, '#2f3c74');
  // Bandeau et barreaudage, au-dessus de l'entrée.
  rect(solid, face, -STRIP, STRIP, HALL_TOP, 23.4, '#33558c', 0.1);
  for (let v = -STRIP; v <= STRIP; v += 0.4) solid.beam(face(v, 23.4, 0.1), face(v, 25.6, 0.1), 0.1, 0.14, '#41699f');
}

/** Hall traversant, du porche à l'eau, et bloc en gradins qui le couvre. */
function plinth(shapes) {
  const [solid, light] = shapes;
  const front = alongV(SHORE, 1);
  for (const face of [alongV(PORCH, -1), front]) {
    glazing(shapes, face, -HALL, HALL, SQUARE, HALL_TOP, { step: 1.8, open: true });
    for (const side of [-1, 1]) glazing(shapes, face, side * HALL, side * STRIP, SQUARE, HALL_TOP);
  }
  rect(solid, flat(SQUARE + 0.05), PORCH, SHORE, -HALL, HALL, '#b5aa98');
  cladding(light, flat(HALL_TOP), PORCH, SHORE, -HALL, HALL, { tones: () => ['#d8d3c6', '#b8b4aa', '#c9c4b6'], course: 4, length: 5 });
  for (const v of [-HALL, HALL]) cladding(solid, alongU(v, 1), PORCH, SHORE, SQUARE, HALL_TOP, BRONZE);

  cladding(solid, front, -STRIP, EAST, LAKE - 2, 13.2, METAL);
  windowRow(shapes, front, -STRIP, EAST, 13.2, 14.4);
  cladding(solid, front, -STRIP, EAST, 14.4, SQUARE, METAL);
  cladding(solid, front, STRIP, EAST, SQUARE, 20.6, METAL);
  windowRow(shapes, front, STRIP, EAST, 20.6, HALL_TOP);
  cladding(solid, front, -STRIP, EAST, HALL_TOP, GARDEN, METAL);
  glazing(shapes, front, -STRIP, STRIP, GARDEN, 27.6, { step: 1.8, rows: 2 });
  cladding(solid, front, -STRIP, STRIP, 27.6, LEDGE, METAL);
  rect(solid, flat(LEDGE), STEP, SHORE, -STRIP, STRIP, ROOFING);
  rail(solid, front(-STRIP, LEDGE), front(STRIP, LEDGE));
  const upper = alongV(STEP, 1);
  cladding(solid, upper, -STRIP, STRIP, LEDGE, TERRACE + 0.3, METAL);
  rail(solid, upper(-STRIP, TERRACE), upper(STRIP, TERRACE));
  rect(solid, flat(TERRACE), NORTH_BLOCK, STEP, -STRIP, STRIP, '#bdb5a4');
}

function windowRow([solid, light], face, s0, s1, sill, head) {
  rect(solid, face, s0, s1, sill - 0.4, head + 0.4, DARK, -0.25);
  const count = Math.round((s1 - s0) / 1.45);
  const step = (s1 - s0) / count;
  for (let i = 0; i < count; i += 1) {
    rect(light, face, s0 + i * step, s0 + i * step + 1, sill, head, pick(PANES), -0.2);
    rect(solid, face, s0 + i * step + 1, s0 + (i + 1) * step, sill, head, pick(METALS));
  }
}

/** Parois des patios, sous-faces des ponts et de l'aile est. */
function courts(shapes) {
  const [solid] = shapes;
  const [from, to] = MIDDLE;
  for (const [v, out, low, end] of [[-STRIP, 1, FIRST, GALLERY], [STRIP, -1, EAST_SOFFIT, SOUTH]]) {
    const wall = alongU(v, out);
    storeys(shapes, wall, NORTH_BLOCK, from, TERRACE, PARAPET, METAL);
    storeys(shapes, wall, from, STEP, TERRACE, BRIDGE, METAL);
    storeys(shapes, wall, STEP, to, Math.max(low, LEDGE), BRIDGE, METAL);
    storeys(shapes, wall, to, SOUTH_BRIDGE, low, PARAPET, METAL);
    storeys(shapes, wall, SOUTH_BRIDGE, end, low, BRIDGE, METAL);
  }
  cladding(solid, alongU(-STRIP, 1), SHORE, to, FIRST, LEDGE, METAL);
  storeys(shapes, alongV(NORTH_BLOCK, 1), -STRIP, STRIP, TERRACE, PARAPET, METAL);
  storeys(shapes, alongV(from, -1), -STRIP, STRIP, BRIDGE, PARAPET, METAL);
  storeys(shapes, alongV(to, 1), -STRIP, STRIP, BRIDGE, PARAPET, METAL);
  storeys(shapes, alongV(SOUTH_BRIDGE, -1), -STRIP, STRIP, BRIDGE, PARAPET, METAL);
  for (const [a, b] of [MIDDLE, [SOUTH_BRIDGE, SOUTH]]) cladding(solid, flat(BRIDGE), a, b, -STRIP, STRIP, BRONZE);

  // Aile est : vide sur le bassin, balcon et poteaux.
  const end = -2;
  cladding(solid, flat(EAST_SOFFIT), end, TOWER, STRIP, EAST, BRONZE);
  storeys(shapes, alongV(end, 1), STRIP, EAST, GARDEN, EAST_SOFFIT, METAL);
  rect(solid, alongU(STRIP, -1), end, SHORE, GARDEN, EAST_SOFFIT, METALS[1]);
  rect(solid, alongU(STRIP, -1), STEP, end, LEDGE, EAST_SOFFIT, METALS[1]);
  rect(solid, flat(GARDEN), end, SHORE, STRIP, EAST, WOOD);
  box(solid, [end, 4.8], [STRIP, EAST], [31, LEDGE], METALS[0]);
  rail(solid, [4.8, LEDGE, -STRIP], [4.8, LEDGE, -EAST]);
  for (const v of [STRIP + 1, EAST - 1]) solid.beam([4, LAKE - 2, -v], [4, EAST_SOFFIT, -v], 0.8, 0.8, STEEL);
}

/** Cage d'escalier ouverte, à l'angle du parc et du bassin. */
function tower(shape) {
  const base = 10;
  const south = alongV(SOUTH, 1);
  slats(shape, south, STRIP, EAST, base, ROOF);
  slats(shape, alongU(EAST, 1), TOWER, SOUTH, base, EAST_SOFFIT);
  slats(shape, alongU(EAST, 1), TOWER + 6, SOUTH, EAST_SOFFIT, ROOF);
  slats(shape, alongU(STRIP, -1), TOWER, SOUTH, base, EAST_SOFFIT);
  slats(shape, alongV(TOWER, -1), STRIP, EAST, base, EAST_SOFFIT);
  rect(shape, alongV(TOWER, 1), STRIP, EAST, EAST_SOFFIT, ROOF, DARK);
  const levels = [16, 19.8, GARDEN, ...FLOORS, ROOF];
  for (const h of levels) box(shape, [TOWER + 0.3, TOWER + 6], [STRIP + 0.3, EAST - 0.3], [h - 0.35, h], FRAME);
  stairs(shape, south, STRIP + 1, EAST - 1, levels, 1.5);
  for (const u of [TOWER + 0.4, TOWER + 6, SOUTH - 0.3]) {
    for (const v of [STRIP + 0.4, EAST - 0.4]) shape.beam([u, base - 2, -v], [u, ROOF, -v], 0.6, 0.6, FRAME);
  }
}

/** Façade du parc : vitrages, coursives et brise-soleil photovoltaïques. */
function southSide(shapes) {
  const [solid] = shapes;
  const glass = alongV(GALLERY, 1);
  const panes = ['#64768a', '#73869a', '#596a7d', '#8998a6', '#a0aab2'];
  const strips = FLOORS.map((h) => [h, h < BRIDGE ? -STRIP : STRIP]);
  for (const [h, end] of strips) {
    glazing(shapes, glass, WEST, end, h + 0.3, h + STOREY - 0.7, { step: 1.55, rows: 1, tones: panes });
    rect(solid, glass, WEST, end, h + STOREY - 0.7, h + STOREY + 0.3, DARK);
    box(solid, [GALLERY, SOUTH], [WEST, end], [h - 0.3, h], DARK);
    rail(solid, [SOUTH - 0.1, h, -WEST], [SOUTH - 0.1, h, -end]);
    awning(solid, h, end === STRIP ? EAST : end);
  }
  awning(solid, ROOF, EAST);
  rect(solid, glass, WEST, -STRIP, GARDEN - 8, FIRST, '#33466e');
  cladding(solid, alongV(GALLERY + 0.1, 1), WEST, -STRIP, GARDEN - 2, FIRST - 0.3, BLUE);
  glazing(shapes, alongV(GALLERY + 0.2, 1), WEST + 0.5, -STRIP - 0.5, GARDEN, 26.6, { rows: 1 });
  cladding(solid, alongV(SOUTH, 1), WEST, EAST, ROOF - 0.5, PARAPET, { ...BLUE, tones: () => BLUES.slice(0, 4) });
  // Passerelle entre la terrasse haute et la cage d'escalier.
  box(solid, [SOUTH - 3, SOUTH + 3], [-STRIP, EAST], [GARDEN - 0.5, GARDEN], FRAME, WOOD);
  rail(solid, [SOUTH - 3, GARDEN, STRIP], [SOUTH - 3, GARDEN, -STRIP]);
  rail(solid, [SOUTH + 3, GARDEN, -4], [SOUTH + 3, GARDEN, -EAST]);
}

/** Auvent de lames, en porte-à-faux devant la façade sud. */
function awning(shape, h, end) {
  const reach = 3.5;
  for (let i = 0; i < 5; i += 1) {
    const u = SOUTH + 0.35 + i * 0.64;
    shape.quad([u, h, -WEST], [u, h, -end], [u + 0.42, h + 0.08, -end], [u + 0.42, h + 0.08, -WEST], '#5a6f9c');
  }
  shape.beam([SOUTH + reach, h, -WEST], [SOUTH + reach, h, -end], 0.14, 0.3, '#eceef0');
  const count = Math.round((end - WEST) / 3.4);
  for (let i = 0; i <= count; i += 1) {
    const v = WEST + ((end - WEST) * i) / count;
    shape.beam([SOUTH - 0.2, h - 0.1, -v], [SOUTH + reach, h - 0.1, -v], 0.14, 0.22, STEEL);
  }
}

/** Dalle de couverture, édicules, mât et deux nappes de panneaux solaires mobiles, en position ouverte. */
function roof(shape) {
  for (const [a, b] of [[WEST, -STRIP], [STRIP, EAST]]) rect(shape, flat(ROOF), NORTH + 1.4, SOUTH, a, b, ROOFING);
  for (const [a, b] of [[NORTH + 1.4, NORTH_BLOCK], MIDDLE, [SOUTH_BRIDGE, SOUTH]]) rect(shape, flat(ROOF), a, b, -STRIP, STRIP, ROOFING);
  rect(shape, flat(ROOF - 0.15), GALLERY, SOUTH, WEST, EAST, DARK);
  for (const v of [WEST + 0.1, EAST - 0.1]) rail(shape, [NORTH, ROOF + 0.3, -v], [SOUTH, ROOF + 0.3, -v]);
  for (const v of [-STRIP - 0.4, STRIP + 0.4]) shape.beam([NORTH + 3, 55.2, -v], [SOUTH - 2, 55.2, -v], 0.4, 0.8, FRAME);

  const plant = '#7d858d';
  for (const [us, vs] of [[[-35, -15.2], [14.3, 20.2]], [[20, 31.6], [14.2, 20]], [[-35.3, -20.4], [-20.8, -14.8]], [[17.5, 31.5], [-21, -14.8]]]) {
    box(shape, us, vs, [ROOF, 58.1], '#4e5663', plant);
  }
  box(shape, [-20.4, -16.6], [-23, -19.2], [ROOF, 59.5], '#4e5663', STEEL);
  for (const u of [-2.8, 1.2, 9, 13]) box(shape, [u, u + 2.8], [-22, -15.6], [ROOF + 0.4, 56.1], '#d9dbdc');

  const [mu, mv, wide] = [33.4, -15.2, 1.1];
  const corners = [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([a, b]) => [mu + a * wide, mv + b * wide]);
  corners.forEach(([u, v], i) => {
    const [nu, nv] = corners[(i + 1) % 4];
    shape.beam([u, ROOF, -v], [u, 65.4, -v], 0.14, 0.14, STEEL);
    for (let h = ROOF; h < 65; h += 2.1) {
      shape.beam([u, h, -v], [nu, h + 2.1, -nv], 0.08, 0.08, STEEL);
      shape.beam([u, h + 2.1, -v], [nu, h + 2.1, -nv], 0.08, 0.08, STEEL);
    }
  });

  canopy(shape, -44, -27.7, 4);
  canopy(shape, -15.2, 4.4, 5);
  canopy(shape, 21.7, 41.3, 5);
}

/** Nappe de panneaux inclinés, sur poutres treillis. */
function canopy(shape, u0, u1, rows) {
  const pitch = (u1 - u0) / rows;
  const half = STRIP + 0.5;
  const cells = 13;
  for (let i = 0; i < rows; i += 1) {
    const [a, b] = [u0 + i * pitch + 0.25, u0 + (i + 1) * pitch - 0.25];
    const slope = (k) => 58.2 + 0.5 * k;
    shape.quad([a, slope(0), half], [b, slope(1), half], [b, slope(1), -half], [a, slope(0), -half], '#d3d8de');
    for (let j = 0; j < cells; j += 1) {
      for (const [k, l] of [[0.03, 0.48], [0.52, 0.97]]) {
        const [p, q] = [a + (b - a) * k, a + (b - a) * l];
        const [v0, v1] = [-half + (2 * half * (j + 0.06)) / cells, -half + (2 * half * (j + 0.94)) / cells];
        shape.quad([p, slope(k) + 0.04, -v0], [q, slope(l) + 0.04, -v0], [q, slope(l) + 0.04, -v1], [p, slope(k) + 0.04, -v1], '#4f6187');
      }
    }
  }
  for (let i = 0; i <= rows; i += 1) {
    const u = u0 + i * pitch;
    for (const h of [56.3, 58]) shape.beam([u, h, half], [u, h, -half], 0.16, 0.16, STEEL);
    for (let j = 0; j < 12; j += 1) {
      const v = -half + (2 * half * j) / 12;
      const next = v + half / 6;
      shape.beam([u, j % 2 ? 58 : 56.3, -v], [u, j % 2 ? 56.3 : 58, -next], 0.1, 0.1, STEEL);
    }
  }
  for (const v of [-half, half]) {
    for (const h of [56.3, 58]) shape.beam([u0, h, -v], [u1, h, -v], 0.16, 0.16, STEEL);
    for (const u of [u0 + 0.5, u1 - 0.5]) shape.beam([u, ROOF, -v], [u, 56.3, -v], 0.3, 0.3, STEEL);
  }
}

/** Lettres de l'entrée, tournées vers la place. */
function sign(text, width, v) {
  const board = panel([text], width, 0.95, { ground: '#33558c' });
  board.position.set(NORTH - 0.2, 22.75, -v);
  board.rotation.y = -Math.PI / 2;
  return board;
}

export function build() {
  const solid = new Facets({ stone: false, glow: 0.04 });
  const light = new Facets({ stone: false, glow: 0.8 });
  const shapes = [solid, light];
  eastSide(shapes);
  westSide(shapes);
  westBase(shapes);
  northSide(shapes);
  plinth(shapes);
  courts(shapes);
  tower(solid);
  southSide(shapes);
  roof(solid);
  rect(solid, flat(LAKE), SHORE, 33, -8, EAST, '#4d6b7c');
  const group = new THREE.Group();
  group.add(solid.mesh(), light.mesh(), sign('HÔTEL DE VILLE', 5.6, 8.5), sign('Liberté, Égalité, Fraternité', 7.6, -7.5));
  return group;
}
