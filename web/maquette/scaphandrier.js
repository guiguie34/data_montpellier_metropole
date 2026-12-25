// Immeuble du « Scaphandrier », place de la Comédie : pointe est de l'îlot, rotonde coiffée d'un dôme à hublots.
// Contour BD TOPO, hauteurs LiDAR HD de l'IGN, façades d'après photos de rue. Repère : u vers l'est, v vers le nord, h altitude.
import * as THREE from '../vendor/three/three.module.min.js';
import { Facets } from './monuments.js';

const STONE = '#ece1c8';
const STONE_DARK = '#d8cbae';
const WHITE = '#f5eddb';
const GLASS = '#4e5862';
const SHOP = '#8a8378';
const IRON = '#3c3b3a';
const SLATE = '#666a74';
const ZINC = '#8d929a';

const FOOT = 33.8;
const STREET = 35.3;
const MEZZ = 40; // fin du rez-de-chaussée
const BALUSTRADE = 44.2;
const IRONWORK = 51.2;
const CORNICE = 54.6;
const EAVES = 55.3;
const ROOF = 59.3;
const CENTRE = [12.3, 5.5]; // rotonde de la pointe
const RADIUS = 3.7;

const at = ([u, v], h) => [u, h, -v];
const around = (deg, r = RADIUS) => [CENTRE[0] + r * Math.cos((deg * Math.PI) / 180), CENTRE[1] + r * Math.sin((deg * Math.PI) / 180)];
const ARC = [-60, -35, -10, 15, 40, 65, 90].map((a) => around(a));
const START = [-6, -12];
const END = [-13, 14];
const REAR = [-17, 1];
const PLAN = [START, ...ARC, END, REAR]; // sens trigonométrique

/** Repère d'un pan de façade : s vers la droite, h altitude, d en saillie. */
function face(a, b) {
  const long = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const way = [(b[0] - a[0]) / long, (b[1] - a[1]) / long];
  const p = (s, h, d = 0) => at([a[0] + way[0] * s + way[1] * d, a[1] + way[1] * s - way[0] * d], h);
  return { long, p };
}

const panel = (shape, f, s0, s1, h0, h1, d, color, pattern) =>
  shape.quad(f.p(s0, h0, d), f.p(s1, h0, d), f.p(s1, h1, d), f.p(s0, h1, d), color, pattern);

/** Saillie horizontale : dessous, devant, dessus. */
function ledge(shape, f, s0, s1, h0, h1, d, color) {
  panel(shape, f, s0, s1, h0, h1, d, color);
  shape.quad(f.p(s0, h1, d), f.p(s1, h1, d), f.p(s1, h1, 0), f.p(s0, h1, 0), color);
  shape.quad(f.p(s0, h0, 0), f.p(s1, h0, 0), f.p(s1, h0, d), f.p(s0, h0, d), STONE_DARK);
}

/** Fenêtre : encadrement clair, vitre, traverse et linteau saillant. */
function glazing(shape, f, c, h0, h1, wide) {
  panel(shape, f, c - wide / 2 - 0.22, c + wide / 2 + 0.22, h0 - 0.1, h1 + 0.2, 0.05, WHITE);
  panel(shape, f, c - wide / 2, c + wide / 2, h0, h1, 0.08, GLASS);
  panel(shape, f, c - 0.05, c + 0.05, h0, h1, 0.1, WHITE);
  ledge(shape, f, c - wide / 2 - 0.35, c + wide / 2 + 0.35, h1 + 0.2, h1 + 0.45, 0.25, WHITE);
}

/** Baie en plein cintre du premier étage. */
function arch(shape, f, c, h0, spring, wide) {
  const ring = (r, k) => [c - r * Math.cos((k * Math.PI) / 6), spring + r * Math.sin((k * Math.PI) / 6)];
  panel(shape, f, c - wide / 2, c + wide / 2, h0, spring, 0.08, GLASS);
  for (let k = 0; k < 6; k += 1) {
    const [a, b, outA, outB] = [ring(wide / 2, k), ring(wide / 2, k + 1), ring(wide / 2 + 0.3, k), ring(wide / 2 + 0.3, k + 1)];
    shape.quad(f.p(c, spring, 0.08), f.p(...b, 0.08), f.p(...a, 0.08), f.p(c, spring, 0.08), GLASS);
    shape.quad(f.p(...a, 0.2), f.p(...outA, 0.2), f.p(...outB, 0.2), f.p(...b, 0.2), WHITE);
  }
  panel(shape, f, c - 0.05, c + 0.05, h0, spring + wide / 2, 0.11, WHITE);
  panel(shape, f, c - 0.18, c + 0.18, spring + wide / 2, spring + wide / 2 + 0.55, 0.3, STONE_DARK); // clef sculptée
}

/** Garde-corps ajouré : lisse et barreaux (pierre ou fer). */
function railing(shape, f, s0, s1, h, d, color, step, thick) {
  ledge(shape, f, s0, s1, h + 0.9, h + 1.05, d, color);
  const n = Math.max(2, Math.round((s1 - s0) / step));
  for (let i = 0; i <= n; i += 1) {
    const s = s0 + ((s1 - s0 - thick) * i) / n;
    panel(shape, f, s, s + thick, h, h + 0.9, d - 0.03, color);
  }
}

/** Balcon sur consoles. */
function balcony(shape, f, s0, s1, h, d, stone) {
  ledge(shape, f, s0, s1, h - 0.28, h, d, WHITE);
  for (let s = s0 + 0.15; s < s1; s += 1.45) panel(shape, f, s, s + 0.22, h - 0.85, h - 0.28, d * 0.55, STONE_DARK);
  if (stone) railing(shape, f, s0, s1, h, d, WHITE, 0.36, 0.16);
  else railing(shape, f, s0, s1, h, d, IRON, 0.24, 0.07);
}

/** Lucarne de pierre à fronton arrondi, posée au-dessus de la corniche. */
function dormer(shape, f, c, wide) {
  const [h0, h1, d] = [EAVES, EAVES + 2.3, 0.05];
  panel(shape, f, c - wide / 2, c + wide / 2, h0, h1, d, WHITE);
  panel(shape, f, c - wide / 2 + 0.25, c + wide / 2 - 0.25, h0 + 0.4, h1 - 0.25, d + 0.03, GLASS);
  for (const s of [c - wide / 2, c + wide / 2]) {
    const side = s < c ? [f.p(s, h0, -1.2), f.p(s, h0, d), f.p(s, h1, d), f.p(s, h1, -1.2)]
      : [f.p(s, h0, d), f.p(s, h0, -1.2), f.p(s, h1, -1.2), f.p(s, h1, d)];
    shape.quad(...side, STONE_DARK);
  }
  ledge(shape, f, c - wide / 2 - 0.2, c + wide / 2 + 0.2, h1, h1 + 0.22, 0.3, WHITE);
  const crown = [[-0.5, 0], [-0.36, 0.5], [0, 0.72], [0.36, 0.5], [0.5, 0]];
  for (let i = 0; i < crown.length - 1; i += 1) {
    const [a, b] = [crown[i], crown[i + 1]].map(([x, y]) => [c + x * wide, h1 + 0.22 + y]);
    shape.quad(f.p(c, h1 + 0.22, d), f.p(...b, d), f.p(...a, d), f.p(c, h1 + 0.22, d), WHITE);
    shape.quad(f.p(...a, -1.2), f.p(...a, d), f.p(...b, d), f.p(...b, -1.2), ZINC);
  }
}

/** Travées d'un pan : rez-de-chaussée, arcades, trois étages carrés et lucarnes. */
function bays(shape, f, n, { dormers = true, small = false } = {}) {
  const step = f.long / n;
  const wide = Math.min(1.35, step * 0.52);
  for (let i = 0; i < n; i += 1) {
    const c = step * (i + 0.5);
    panel(shape, f, c - step * 0.4, c + step * 0.4, STREET - 0.5, STREET + 3.3, 0.06, SHOP);
    panel(shape, f, c - step * 0.33, c + step * 0.33, STREET + 0.1, STREET + 3, 0.09, GLASS);
    panel(shape, f, c - step * 0.38, c + step * 0.38, STREET + 3.3, STREET + 3.8, 0.12, IRON);
    arch(shape, f, c, MEZZ + 0.6, MEZZ + 2.4, Math.min(2.1, step * 0.72));
    glazing(shape, f, c, BALUSTRADE + 0.1, BALUSTRADE + 2.7, wide);
    glazing(shape, f, c, 47.9, 50.3, wide);
    glazing(shape, f, c, IRONWORK + 0.1, IRONWORK + 2.5, wide);
    if (!small) balcony(shape, f, c - wide / 2 - 0.3, c + wide / 2 + 0.3, 47.8, 0.55, false);
    if (dormers) dormer(shape, f, c, Math.min(1.9, step * 0.64));
  }
  // Pilastres entre les travées.
  for (let i = 0; i <= n; i += 1) {
    const s = Math.min(f.long - 0.4, Math.max(0, step * i - 0.2));
    panel(shape, f, s, s + 0.4, BALUSTRADE, CORNICE, 0.14, WHITE);
    panel(shape, f, s - 0.05, s + 0.45, CORNICE - 0.8, CORNICE, 0.24, STONE_DARK);
  }
}

/** Bandeaux, corniche et balcons filants d'un pan. */
function bands(shape, f, ground = true) {
  if (ground) {
    ledge(shape, f, 0, f.long, MEZZ - 0.15, MEZZ + 0.25, 0.3, WHITE);
    for (let h = STREET + 0.9; h < MEZZ - 0.3; h += 0.8) panel(shape, f, 0, f.long, h, h + 0.08, 0.03, STONE_DARK);
  }
  balcony(shape, f, 0, f.long, BALUSTRADE, 0.85, true);
  ledge(shape, f, 0, f.long, 47.45, 47.65, 0.18, WHITE);
  balcony(shape, f, 0, f.long, IRONWORK, 0.7, false);
  ledge(shape, f, 0, f.long, CORNICE, CORNICE + 0.3, 0.35, STONE_DARK);
  ledge(shape, f, 0, f.long, CORNICE + 0.3, EAVES, 0.7, WHITE);
}

/** Contour rentré de `d` mètres. */
function inset(d) {
  return PLAN.map((p, i) => {
    const [a, b] = [PLAN[(i + PLAN.length - 1) % PLAN.length], PLAN[(i + 1) % PLAN.length]];
    const inward = (from, to) => {
      const l = Math.hypot(to[0] - from[0], to[1] - from[1]);
      return [-(to[1] - from[1]) / l, (to[0] - from[0]) / l];
    };
    const [n, m] = [inward(a, p), inward(p, b)];
    const k = d / Math.max(0.4, 1 + n[0] * m[0] + n[1] * m[1]);
    return [p[0] + (n[0] + m[0]) * k, p[1] + (n[1] + m[1]) * k];
  });
}

/** Murs, brisis d'ardoise, toit et souches de cheminée. */
function body(shape) {
  const top = inset(1.6);
  const middle = [-2, 2];
  PLAN.forEach((a, i) => {
    const j = (i + 1) % PLAN.length;
    const b = PLAN[j];
    shape.quad(at(a, FOOT), at(b, FOOT), at(b, EAVES), at(a, EAVES), STONE);
    shape.quad(at(a, EAVES), at(b, EAVES), at(top[j], ROOF), at(top[i], ROOF), SLATE, ['seats', 0.6]);
    shape.beam(at(top[i], ROOF), at(top[j], ROOF), 0.3, 0.3, ZINC);
    shape.quad(at(middle, ROOF + 0.5), at(top[i], ROOF), at(top[j], ROOF), at(top[j], ROOF), ZINC);
  });
  for (const [u, v] of [[-10, 6], [-5, -5], [-3, 9], [1, -1], [4, 7], [7, 2]]) {
    shape.beam([u, ROOF - 0.3, -v], [u, ROOF + 1.7, -v], 1.5, 0.6, STONE_DARK);
    shape.beam([u - 0.4, ROOF + 1.9, -v], [u + 0.4, ROOF + 1.9, -v], 0.35, 0.4, '#b4745a');
  }
}

/** Surface de révolution autour de la rotonde ; profil : [altitude, rayon]. */
function turned(shape, profile, color, sides = 16, pattern) {
  for (let i = 0; i < profile.length - 1; i += 1) {
    const [[h0, r0], [h1, r1]] = [profile[i], profile[i + 1]];
    for (let k = 0; k < sides; k += 1) {
      const [a, b] = [(360 * k) / sides, (360 * (k + 1)) / sides];
      shape.quad(at(around(a, r0), h0), at(around(b, r0), h0), at(around(b, r1), h1), at(around(a, r1), h1), color, pattern);
    }
  }
}

/** Hublot à collerette de pierre, sur le flanc du dôme. */
function porthole(shape, deg, h, r, out) {
  const a = (deg * Math.PI) / 180;
  const p = (x, y, d) => at([CENTRE[0] + Math.cos(a) * d - Math.sin(a) * x, CENTRE[1] + Math.sin(a) * d + Math.cos(a) * x], h + y);
  const n = 12;
  for (let k = 0; k < n; k += 1) {
    const [s, t] = [(2 * Math.PI * k) / n, (2 * Math.PI * (k + 1)) / n];
    const c = (q, rr, d) => p(Math.cos(q) * rr, Math.sin(q) * rr, d);
    shape.quad(p(0, 0, out), c(s, r, out), c(t, r, out), p(0, 0, out), GLASS);
    shape.quad(c(s, r, out + 0.15), c(s, r * 1.55, out + 0.1), c(t, r * 1.55, out + 0.1), c(t, r, out + 0.15), WHITE);
    shape.quad(c(s, r * 1.55, out - 1.4), c(t, r * 1.55, out - 1.4), c(t, r * 1.55, out + 0.1), c(s, r * 1.55, out + 0.1), ZINC);
  }
  shape.beam(p(-0.05, -r, out + 0.05), p(-0.05, r, out + 0.05), 0.1, 0.1, WHITE);
  shape.beam(p(-r, 0, out + 0.05), p(r, 0, out + 0.05), 0.1, 0.1, WHITE);
  shape.beam(p(0, r * 1.5, out), p(0, r * 2.2, out), 0.35, 0.35, WHITE);
}

/** Le « casque » : tambour percé, dôme renflé, lanternon et épi. */
function helmet(shape) {
  turned(shape, [[EAVES, RADIUS], [58, RADIUS - 0.25]], STONE);
  turned(shape, [[58, RADIUS - 0.25], [58.2, RADIUS + 0.25], [58.6, RADIUS + 0.25], [58.8, RADIUS - 0.3]], WHITE);
  for (let k = 0; k < 16; k += 1) {
    const deg = 22.5 * k + 11.25;
    const f = face(around(deg - 6, RADIUS - 0.1), around(deg + 6, RADIUS - 0.1));
    panel(shape, f, 0.05, f.long - 0.05, 55.9, 57.6, 0.05, GLASS);
    ledge(shape, f, -0.05, f.long + 0.05, 57.6, 57.85, 0.25, WHITE);
  }
  turned(shape, [[58.8, 3.3], [59.6, 3.65], [60.7, 3.65], [62, 3.2], [63.3, 2.3], [64.3, 1.3], [64.9, 0.85]], SLATE, 16);
  for (let k = 0; k < 8; k += 1) { // côtes de zinc
    const rib = [[58.8, 3.34], [59.6, 3.69], [60.7, 3.69], [62, 3.24], [63.3, 2.34], [64.9, 0.89]];
    for (let i = 0; i < rib.length - 1; i += 1) shape.beam(at(around(45 * k - 22.5, rib[i][1]), rib[i][0]), at(around(45 * k - 22.5, rib[i + 1][1]), rib[i + 1][0]), 0.14, 0.14, ZINC);
  }
  porthole(shape, 15, 61.2, 0.85, 3.75);
  porthole(shape, -75, 61.2, 0.65, 3.65);
  porthole(shape, 105, 61.2, 0.65, 3.65);
  turned(shape, [[64.9, 1], [65.1, 1]], WHITE, 8);
  turned(shape, [[65.1, 0.65], [66, 0.65]], GLASS, 8);
  turned(shape, [[66, 0.9], [66.5, 0.55], [67, 0.12]], ZINC, 8);
  shape.beam(at(CENTRE, 66.8), at(CENTRE, 68.2), 0.12, 0.12, IRON);
}

/** Rotonde : une travée par facette, avec colonnes et cartouches sculptés. */
function rotunda(shape) {
  for (let i = 0; i < ARC.length - 1; i += 1) {
    const f = face(ARC[i], ARC[i + 1]);
    bands(shape, f);
    if (i % 2 === 1) bays(shape, f, 1, { dormers: false, small: i !== 3 });
    else {
      panel(shape, f, 0.25, f.long - 0.25, BALUSTRADE + 1.1, 47.2, 0.12, STONE_DARK);
      glazing(shape, f, f.long / 2, 48.4, 50.1, 0.6);
      arch(shape, f, f.long / 2, MEZZ + 0.8, MEZZ + 2.4, 0.9);
    }
    shape.beam(f.p(0, BALUSTRADE, 0.2), f.p(0, IRONWORK - 0.3, 0.2), 0.28, 0.28, WHITE);
    shape.beam(f.p(0, IRONWORK, 0.2), f.p(0, CORNICE, 0.2), 0.28, 0.28, WHITE);
  }
  // Fronton sculpté sous le dôme (la vigne et le rail).
  const f = face(ARC[3], ARC[4]);
  const c = f.long / 2;
  panel(shape, f, c - 1.6, c + 1.6, EAVES, EAVES + 1.5, 0.55, WHITE);
  shape.quad(f.p(c - 1.8, EAVES + 1.5, 0.6), f.p(c + 1.8, EAVES + 1.5, 0.6), f.p(c + 0.4, EAVES + 2.9, 0.6), f.p(c - 0.4, EAVES + 2.9, 0.6), WHITE);
  for (const [s, h] of [[-0.6, 0.6], [0, 0.85], [0.6, 0.6]]) shape.beam(f.p(c + s, EAVES + h - 0.3, 0.65), f.p(c + s, EAVES + h + 0.3, 0.65), 0.4, 0.3, STONE_DARK);
}

export function build() {
  const shape = new Facets({ stone: true, glow: 0.3 });
  body(shape);
  const south = face(START, ARC[0]);
  const north = face(ARC.at(-1), END);
  for (const [f, n] of [[south, 8], [north, 8]]) {
    bands(shape, f);
    bays(shape, f, n);
  }
  rotunda(shape);
  helmet(shape);
  const group = new THREE.Group();
  group.add(shape.mesh());
  return group;
}
