// Salle Arena du parc des expositions (Pérols). Contour BD TOPO et toiture relevée sur le LiDAR HD de l'IGN,
// proue, sous-face et bardage d'après les photos de Wikimedia Commons. Aucune enseigne.
// Repère du relevé : u vers l'est-sud-est (de la proue vers les quais), v vers le nord ; h altitude.
import * as THREE from '../vendor/three/three.module.min.js';
import { Facets } from './monuments.js';

const METAL = ['#e4e2de', '#d4cabb', '#f1efea', '#c2b8ae', '#cbc3cb', '#dcd3c2', '#b5aba4'];
const PURPLE = ['#d89cc4', '#ebb6d8', '#bd82ae', '#f6cce6', '#cc90ba'];
const GLASS = ['#8db4c6', '#7a9fb2', '#a0c4d2'];
const FIN = '#c9bd93';
const WHITE = '#e8e6e0';
const ROOF = '#a29d96';
const PANEL = '#46548a';
const SHED = '#d5dbe0';

const ORIGIN = [-28, -2]; // point `place` dans le repère du relevé
const FOOT = 2; // le sol est vers 3,4
const WEST = -111.7; // bord de la proue
const GLAZING = -93;
const EAST = 56;
const SOUTH = -57.7;
const NORTH = 53.4;
const TOP = 28.8;
const LOW = 20.8;
const LIP = 15.2; // haut du vitrage, sous la proue
const SLOPE = [0, 30]; // le toit descend de TOP à LOW

const at = (u, v, h) => [u - ORIGIN[0], h, -(v - ORIGIN[1])];
const roof = (u) => TOP - (TOP - LOW) * Math.min(1, Math.max(0, (u - SLOPE[0]) / (SLOPE[1] - SLOPE[0])));
/** Tirage reproductible dans une palette. */
const pick = (colors, i, j) => colors[Math.abs(Math.floor(Math.sin(i * 127.1 + j * 311.7) * 43758.5)) % colors.length];

/** Partie d'un polygone convexe où `side` est positif. */
function clip(polygon, side) {
  const out = [];
  polygon.forEach((a, i) => {
    const b = polygon[(i + 1) % polygon.length];
    const [da, db] = [side(a), side(b)];
    if (da >= 0) out.push(a);
    if (da * db < 0) out.push(a.map((x, k) => x + ((b[k] - x) * da) / (da - db)));
  });
  return out;
}

/** Bardage en lames obliques sur un pan vertical ; `pieces` : polygones convexes [x, h], `place(x, h)`. */
function cladding(s, pieces, place, fall, seed) {
  const wide = 1.3;
  for (const piece of pieces) {
    const levels = piece.map(([x, h]) => h + fall * x);
    for (let i = Math.floor(Math.min(...levels) / wide); i * wide < Math.max(...levels); i += 1) {
      const band = clip(clip(piece, ([x, h]) => h + fall * x - i * wide), ([x, h]) => (i + 1) * wide - h - fall * x);
      if (band.length < 3) continue;
      // Chaque lame change de teinte en plusieurs tronçons.
      const xs = band.map(([x]) => x);
      const long = 17;
      const shift = (i * 7) % long;
      for (let j = Math.floor((Math.min(...xs) - shift) / long); j * long + shift < Math.max(...xs); j += 1) {
        const part = clip(clip(band, ([x]) => x - j * long - shift), ([x]) => (j + 1) * long + shift - x);
        const color = pick(METAL, i + seed, j);
        for (let k = 1; k + 1 < part.length; k += 1) {
          s.quad(place(...part[0]), place(...part[k]), place(...part[k + 1]), place(...part[0]), color);
        }
      }
    }
  }
}

/** Grands côtés : la joue s'arrête en biais sous la proue. */
function sides(s) {
  const [a, b] = SLOPE;
  const pieces = [
    [[WEST, TOP], [GLAZING, LIP], [GLAZING, TOP]],
    [[GLAZING, FOOT], [a, FOOT], [a, TOP], [GLAZING, TOP]],
    [[a, FOOT], [b, FOOT], [b, LOW], [a, TOP]],
    [[b, FOOT], [EAST, FOOT], [EAST, LOW], [b, LOW]],
  ];
  cladding(s, pieces, (u, h) => at(u, SOUTH, h), 0.34, 0);
  // Côté nord : abscisse retournée pour garder la face vers l'extérieur.
  const mirrored = pieces.map((p) => p.map(([u, h]) => [-u, h]));
  cladding(s, mirrored, (x, h) => at(-x, NORTH, h), -0.34, 40);
  cladding(s, [[[SOUTH, FOOT], [NORTH, FOOT], [NORTH, LOW], [SOUTH, LOW]]], (v, h) => at(EAST, v, h), 0.34, 80);
  for (const v of [SOUTH, NORTH]) {
    const line = [[WEST, TOP], [a, TOP], [b, LOW], [EAST, LOW]];
    for (let i = 0; i < 3; i += 1) s.beam(at(line[i][0], v, line[i][1]), at(line[i + 1][0], v, line[i + 1][1]), 0.6, 0.7, WHITE);
  }
  s.beam(at(WEST, SOUTH, TOP), at(GLAZING, SOUTH, LIP), 0.7, 0.8, WHITE);
  s.beam(at(WEST, NORTH, TOP), at(GLAZING, NORTH, LIP), 0.7, 0.8, WHITE);
}

/** La proue : sous-face violette mouchetée et mur de verre en retrait. */
function prow(s) {
  const [nu, nv] = [6, 30];
  const under = (i, j) => at(WEST + ((GLAZING - WEST) * i) / nu, SOUTH + ((NORTH - SOUTH) * j) / nv, TOP - ((TOP - LIP) * i) / nu);
  for (let i = 0; i < nu; i += 1) {
    for (let j = 0; j < nv; j += 1) {
      const [a, b, c, d] = [under(i, j), under(i + 1, j), under(i + 1, j + 1), under(i, j + 1)];
      s.quad(a, b, c, a, pick(PURPLE, i, j));
      s.quad(a, c, d, a, pick(PURPLE, i + 9, j + 4));
    }
  }
  s.beam(at(WEST, SOUTH, TOP), at(WEST, NORTH, TOP), 0.6, 0.8, WHITE);
  const bays = 36;
  const v = (j) => NORTH - ((NORTH - SOUTH) * j) / bays;
  for (let j = 0; j < bays; j += 1) {
    for (const [i, [low, high]] of [[FOOT, 7.6], [7.6, 11.4], [11.4, LIP]].entries()) {
      s.quad(at(GLAZING, v(j), low), at(GLAZING, v(j + 1), low), at(GLAZING, v(j + 1), high), at(GLAZING, v(j), high), pick(GLASS, i, j));
    }
    s.beam(at(GLAZING - 0.25, v(j), FOOT), at(GLAZING - 0.25, v(j), LIP), 0.22, 0.45, FIN);
  }
  for (const h of [7.6, 11.4]) s.beam(at(GLAZING - 0.2, SOUTH, h), at(GLAZING - 0.2, NORTH, h), 0.3, 0.25, WHITE);
}

/** Rectangle posé sur le toit, à `lift` au-dessus. */
const sheet = (s, u0, u1, v0, v1, color, lift = 0.25) =>
  s.quad(at(u0, v0, roof(u0) + lift), at(u1, v0, roof(u1) + lift), at(u1, v1, roof(u1) + lift), at(u0, v1, roof(u0) + lift), color);

function box(s, u0, u1, v0, v1, low, high, color) {
  const ring = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % 4];
    s.quad(at(...a, low), at(...b, low), at(...b, high), at(...a, high), color);
  });
  s.quad(...ring.map((p) => at(...p, high)), color);
}

/** Toiture : panneaux solaires, sheds du pan incliné, machineries. */
function top(s) {
  const [a, b] = SLOPE;
  for (const [u0, u1] of [[WEST, a], [a, b], [b, EAST]]) sheet(s, u0, u1, SOUTH, NORTH, ROOF, 0);
  for (let u = -108; u < -8; u += 10.4) {
    for (let v = -49; v < 40; v += 11) {
      sheet(s, u, u + 4, v, v + 9, PANEL);
      sheet(s, u + 4.6, u + 8.6, v, v + 9, PANEL);
    }
  }
  for (let v = -33; v < 30; v += 8) {
    sheet(s, 3, 14, v, v + 7, SHED);
    sheet(s, 15, 27, v, v + 7, SHED);
  }
  for (let v = -52; v < 48; v += 7) sheet(s, 36, 52, v, v + 5, PANEL);
  for (const v of [-52, 33]) {
    for (let i = 0; i < 4; i += 1) box(s, 1 + i * 6, 5 + i * 6, v, v + 15, roof(4 + i * 6) - 0.5, roof(1 + i * 6) + 1.6, WHITE);
  }
}

/** Escaliers et locaux techniques en gradins contre le côté nord. */
function stairs(s) {
  [[-55, -44, 5], [-44, -34, 9], [-34, -24, 10.5], [-24, -14, 10], [-14, -4, 8], [-4, 4, 4]].forEach(([u0, u1, deep], i) => {
    box(s, u0, u1, NORTH, NORTH + deep, FOOT, 17.8 - (i % 2) * 1.4, WHITE);
  });
}

export function build() {
  const s = new Facets({ glow: 0.25 });
  sides(s);
  prow(s);
  top(s);
  stairs(s);
  const group = new THREE.Group();
  group.add(s.mesh());
  return group;
}
