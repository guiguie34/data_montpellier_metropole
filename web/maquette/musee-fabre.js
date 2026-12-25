// Musée Fabre : ancien collège des Jésuites, ses cours et l'aile contemporaine à l'ouest.
// Plan et hauteurs mesurés sur le LiDAR HD de l'IGN, façades d'après photos.
// Repère local : x vers l'est, y altitude IGN, v vers le nord ; positions notées en Lambert 93 moins (770000, 6279000).
import * as THREE from '../vendor/three/three.module.min.js';
import { Facets } from './monuments.js';

const X0 = 1060;
const Y0 = 565;

const STONE = '#e6d8b8';
const TRIM = '#f1e7cf';
const TILE = '#c99073';
const RIDGE = '#b87f66';
const GLASS = '#56636f';
const PANE = '#c3d0d4';
const WOOD = '#9a6a48';
const EXTENSION = '#e2e0da';
const ZINC = '#aeb4b6';

const at = (x, y, h) => [x - X0, h, -(y - Y0)];

/** Plan vertical d'une façade : de a vers b, l'extérieur à droite. `s` le long du mur, `off` en saillie. */
function face(shape, a, b) {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const [dx, dy] = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
  const p = (s, h, off = 0) => at(a[0] + dx * s + dy * off, a[1] + dy * s - dx * off, h);
  const rect = (s0, s1, h0, h1, color, off = 0) => shape.quad(p(s0, h0, off), p(s1, h0, off), p(s1, h1, off), p(s0, h1, off), color);
  /** Bandeau saillant : face et dessus. */
  const band = (h, tall, deep, s0 = 0, s1 = length) => {
    rect(s0, s1, h, h + tall, TRIM, deep);
    shape.quad(p(s0, h + tall, deep), p(s1, h + tall, deep), p(s1, h + tall), p(s0, h + tall), TRIM);
  };
  /** Fenêtre à encadrement ; `arch` : plein cintre ; `crown` : fronton au-dessus. */
  const window = (s, sill, wide, tall, { arch = false, crown = false, color = GLASS, bars = true } = {}) => {
    rect(s - wide / 2 - 0.18, s + wide / 2 + 0.18, sill - 0.18, sill + tall + (arch ? 0 : 0.18), TRIM, 0.06);
    rect(s - wide / 2, s + wide / 2, sill, sill + tall, color, 0.1);
    if (bars) {
      rect(s - 0.04, s + 0.04, sill, sill + tall, TRIM, 0.12);
      rect(s - wide / 2, s + wide / 2, sill + tall * 0.62, sill + tall * 0.62 + 0.08, TRIM, 0.12);
    }
    if (arch) {
      const rim = (i, r, off) => p(s - r * Math.cos((i * Math.PI) / 6), sill + tall + r * Math.sin((i * Math.PI) / 6), off);
      const centre = p(s, sill + tall, 0.1);
      for (let i = 0; i < 6; i += 2) shape.quad(centre, rim(i + 2, wide / 2, 0.1), rim(i + 1, wide / 2, 0.1), rim(i, wide / 2, 0.1), color);
      for (let i = 0; i < 6; i += 1) shape.quad(rim(i, wide / 2, 0.1), rim(i + 1, wide / 2, 0.1), rim(i + 1, wide / 2 + 0.3, 0.1), rim(i, wide / 2 + 0.3, 0.1), TRIM);
    }
    if (crown) {
      const h = sill + tall + 0.45;
      shape.quad(p(s - wide / 2 - 0.3, h, 0.25), p(s + wide / 2 + 0.3, h, 0.25), p(s, h + 0.75, 0.25), p(s, h + 0.75, 0.25), TRIM);
      band(h - 0.18, 0.18, 0.35, s - wide / 2 - 0.3, s + wide / 2 + 0.3);
    }
  };
  /** Travées régulières sur plusieurs niveaux [appui, hauteur, options]. */
  const rows = (levels, step = 4, wide = 1.3) => {
    const count = Math.floor((length - 1) / step);
    for (let i = 0; i < count; i += 1) {
      const s = length / 2 + (i - (count - 1) / 2) * step;
      for (const [sill, tall, options] of levels) window(s, sill, wide, tall, options);
    }
  };
  return { p, rect, band, window, rows, length };
}

/** Murs d'un quadrilatère [SO, SE, NE, NO]. */
function walls(shape, corners, low, high, color = STONE) {
  corners.forEach((a, i) => face(shape, a, corners[(i + 1) % 4]).rect(0, Math.hypot(corners[(i + 1) % 4][0] - a[0], corners[(i + 1) % 4][1] - a[1]), low, high, color));
}

/** Aile couverte de tuiles à quatre pans, faîtage dans le grand sens. */
function wing(shape, corners, low, eave, ridge) {
  walls(shape, corners, low, eave);
  const far = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
  const turned = far(corners[0], corners[1]) < far(corners[1], corners[2]);
  const [a, b, c, d] = turned ? [1, 2, 3, 0].map((i) => corners[i]) : corners;
  const middle = (p, q) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
  const [w, e] = [middle(a, d), middle(b, c)];
  const inset = Math.min(0.4, (far(a, d) / 2) / far(w, e));
  const mix = (p, q, t) => at(p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, ridge);
  const [r0, r1] = [mix(w, e, inset), mix(e, w, inset)];
  const [A, B, C, D] = [a, b, c, d].map(([x, y]) => at(x, y, eave + 0.1));
  shape.quad(A, B, r1, r0, TILE);
  shape.quad(C, D, r0, r1, TILE);
  shape.quad(B, C, r1, r1, RIDGE);
  shape.quad(D, A, r0, r0, RIDGE);
  corners.forEach((p, i) => face(shape, p, corners[(i + 1) % 4]).band(eave - 0.4, 0.5, 0.4));
}

/** Façade d'entrée sur le parvis : quatre niveaux, neuf travées, attique à fronton et horloge. */
function entrance(shape) {
  const front = face(shape, [1077.1, 565], [1080.1, 604]);
  const middle = 18.8;
  for (const k of [-4, -3, -2, -1, 0, 1, 2, 3, 4]) {
    const s = middle + k * 4.05;
    if (k) front.window(s, 39.4, 1.5, 3);
    front.window(s, 44.9, 1.4, 2.9);
    front.window(s, 49.6, 1.3, 2.4);
    front.window(s, 53.8, 1.3, 1.9);
  }
  for (const h of [43.6, 48.5, 52.9]) front.band(h, 0.3, 0.2);
  front.rect(middle - 1.9, middle + 1.9, 37, 43, TRIM, 0.15);
  front.rect(middle - 1.3, middle + 1.3, 37, 42, WOOD, 0.2);
  front.band(43.5, 0.3, 1.1, middle - 2.3, middle + 2.3);
  front.band(48.4, 0.3, 0.9, middle - 2, middle + 2);
  for (const h of [44.7, 49.6]) front.rect(middle - 2.1, middle + 2.1, h, h + 0.12, GLASS, h < 46 ? 1.1 : 0.9);

  // Attique central, coiffé d'un fronton.
  walls(shape, [[1069, 574.8], [1078.4, 574.8], [1079.2, 592.8], [1069, 592.8]], 57.5, 61.6);
  const attic = face(shape, [1078.4, 574.8], [1079.2, 592.8]);
  for (const k of [-1, 0, 1]) attic.window(9 + k * 4.8, 58.5, 1.2, 1.9);
  attic.band(61.3, 0.45, 0.45);
  const w = attic.length;
  const top = 64.6;
  shape.quad(attic.p(0, 61.7, 0.2), attic.p(w, 61.7, 0.2), attic.p(w / 2, top, 0.2), attic.p(w / 2, top, 0.2), STONE);
  shape.quad(attic.p(3.8, 62, 0.3), attic.p(w - 3.8, 62, 0.3), attic.p(w / 2 + 1.5, 63.3, 0.3), attic.p(w / 2 - 1.5, 63.3, 0.3), '#cdbf9e');
  const clock = (i) => attic.p(w / 2 + 0.75 * Math.cos((i * Math.PI) / 4), 62.7 + 0.75 * Math.sin((i * Math.PI) / 4), 0.4);
  for (let i = 0; i < 8; i += 2) shape.quad(attic.p(w / 2, 62.7, 0.4), clock(i), clock(i + 1), clock(i + 2), '#eef2f4');
  const [left, right, ridge] = [attic.p(0, 61.7, 0.5), attic.p(w, 61.7, 0.5), attic.p(w / 2, top + 0.2, 0.5)];
  const rear = ([x, h, z]) => [x - 10, h, z];
  shape.quad(right, rear(right), rear(ridge), ridge, TILE);
  shape.quad(rear(left), left, ridge, rear(ridge), TILE);
  shape.quad(rear(right), rear(left), rear(ridge), rear(ridge), STONE);
  shape.beam(attic.p(w / 2, top, -0.3), attic.p(w / 2, top + 1.6, -0.3), 0.5, 0.5, '#6b625a');
}

/** Façade néoclassique sur l'Esplanade : soubassement à bossages et arcades, étage à frontons, statues. */
function esplanade(shape) {
  const front = face(shape, [1111.2, 531], [1115.2, 564]);
  const w = front.length;
  for (let h = 38; h < 43.6; h += 0.7) front.rect(0, w, h, h + 0.12, '#bcae8e', 0.04);
  // Deux pavillons d'angle et l'avant-corps central, en légère saillie.
  for (const [s0, s1] of [[0, 4.6], [w / 2 - 3, w / 2 + 3], [w - 4.6, w]]) {
    for (const s of [s0 + 0.35, s1 - 0.35]) {
      front.rect(s - 0.3, s + 0.3, 44.4, 50.9, TRIM, 0.35);
      shape.beam(front.p(s, 52.6, 0), front.p(s, 54.4, 0), 0.6, 0.6, TRIM);
    }
    front.band(52.1, 0.5, 0.2, s0, s1);
  }
  for (let i = -3; i <= 3; i += 1) {
    const s = w / 2 + i * 4.5;
    if (i) front.window(s, 39, 1.6, 2.6, { arch: true });
    front.window(s, 45.3, 1.7, 4, { crown: true });
    for (let j = -2; j <= 2; j += 1) front.rect(s + j * 0.45 - 0.09, s + j * 0.45 + 0.09, 44.2, 45, TRIM, 0.35);
    front.band(45, 0.22, 0.45, s - 1.25, s + 1.25);
  }
  front.window(w / 2, 37.2, 2.5, 4.2, { arch: true, color: WOOD, bars: false });
  front.band(43.7, 0.45, 0.35);
  front.band(50.9, 0.6, 0.55);
}

/** Toit vitré ou verrière : rectangle presque plat barré de nervures. */
function skylight(shape, x0, x1, y0, y1, h, ribs) {
  shape.quad(at(x0, y0, h), at(x1, y0, h), at(x1, y1, h), at(x0, y1, h), PANE);
  for (let i = 0; i <= ribs; i += 1) {
    const y = y0 + ((y1 - y0) * i) / ribs;
    shape.beam(at(x0, y, h + 0.1), at(x1, y, h + 0.1), 0.25, 0.2, EXTENSION);
  }
}

export function build() {
  const shape = new Facets({ stone: true, glow: 0.3 });

  // Bâtiments du nord, autour de la cour haute.
  wing(shape, [[1039, 593], [1064, 593], [1064, 606], [1039, 605]], 41, 57.3, 60);
  wing(shape, [[1064, 564.5], [1077.1, 565], [1080.1, 604], [1064, 605]], 36.5, 57.5, 60.5);
  wing(shape, [[1037, 563], [1064.5, 563.5], [1064.5, 578], [1037, 578]], 41, 57.5, 60.5);
  wing(shape, [[1003, 562], [1037, 563], [1037, 573], [1003, 573]], 41, 56.5, 58.8);
  entrance(shape);

  // Aile contemporaine, cour à verrières et liaison basse.
  const extension = [[1001, 573], [1016, 573], [1016, 603.5], [1004, 603.5]];
  walls(shape, extension, 41, 55.3, EXTENSION);
  shape.quad(...extension.map(([x, y]) => at(x, y, 55.3)), ZINC);
  const street = face(shape, [1004, 603.5], [1001, 573]);
  street.rect(1, street.length - 1, 43.8, 46.8, GLASS, 0.1);
  for (let s = 2; s < street.length - 1; s += 1.6) street.rect(s, s + 0.45, 46.8, 54.6, ZINC, 0.3);
  for (let y = 576; y < 601; y += 3.2) skylight(shape, 1020, 1034, y, y + 1.7, 43.4, 1);
  walls(shape, [[1037, 578], [1044, 578], [1044, 593], [1037, 593]], 41, 47.5, EXTENSION);
  skylight(shape, 1037, 1044, 578, 593, 47.5, 4);

  // Collège, au sud : trois ailes parallèles, puis la cour vers l'Esplanade.
  wing(shape, [[1043, 523], [1053, 524], [1053, 562], [1043, 562]], 35, 52.2, 54.4);
  wing(shape, [[1061, 525], [1071, 526], [1071, 565], [1061, 565]], 35, 52.2, 54.4);
  walls(shape, [[1053, 524], [1061, 525], [1061, 562], [1053, 562]], 35, 50.4);
  skylight(shape, 1053, 1061, 525, 561, 50.6, 12);
  wing(shape, [[1071, 553], [1100, 553], [1100, 564.5], [1071, 564.5]], 35, 51.6, 54);
  wing(shape, [[1071, 526], [1098, 529.4], [1098, 539], [1071, 539]], 35, 51.6, 53.8);
  wing(shape, [[1096, 529.2], [1111.2, 531], [1115.2, 564], [1098, 564]], 35, 51.5, 54.3);
  for (const x of [1077.5, 1083.5, 1089.5]) {
    skylight(shape, x, x + 3.4, 558, 561, 53.6, 2);
    skylight(shape, x, x + 3.4, 531, 534.5, 53.5, 2);
  }
  esplanade(shape);

  // Fenêtres des rues et des cours.
  const usual = (ground) => [[ground + 1.4, 2.4], [ground + 6, 2.5], [ground + 10.4, 2]];
  face(shape, [1043, 522.75], [1111.2, 530.75]).rows(usual(36.6), 4.2);
  face(shape, [1096, 539], [1071, 539]).rect(0, 25, 37, 40.5, GLASS, 0.1);
  face(shape, [1071, 553], [1096, 553]).rows(usual(37));
  face(shape, [1096, 553], [1096, 539]).rows(usual(37));
  face(shape, [1096, 539], [1071, 539]).rows([[43, 2.5], [47.4, 2]]);
  face(shape, [1111, 564], [1071, 564.5]).rows([[46.4, 2.2]]);
  face(shape, [1064, 606], [1039, 605]).rows(usual(43), 4.4);
  face(shape, [1080.1, 604], [1064, 605]).rows(usual(43), 4.4);
  face(shape, [1003, 562], [1043, 563]).rows([[45, 2.4], [50, 2.4]], 4.4);
  face(shape, [1039, 593], [1064, 593]).rows(usual(43));
  face(shape, [1064, 593], [1064, 578]).rows(usual(43));

  const group = new THREE.Group();
  group.add(shape.mesh());
  return group;
}
