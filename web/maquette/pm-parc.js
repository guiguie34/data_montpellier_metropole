// Immeubles du Parc Marianne, au sud du parc Georges-Charpak (Port Marianne).
// Volumes relevés sur le LiDAR HD de l'IGN (2021), façades et teintes d'après les vues de rue Panoramax.
// Repère : u le long de l'avenue (20,5° de l'est), v vers le parc, h altitude IGN ; tout en mètres.
import * as THREE from '../vendor/three/three.module.min.js';
import { Facets } from './monuments.js';

const FLOOR = 3; // hauteur d'étage
const BAY = 7; // largeur visée d'une travée
const WHITE = '#efece4';
const GLASS = '#7b8f9e';
const DARK = '#4a4a4c';
const RAIL = '#c3d2d6';
const ROOF = '#bcb8ae';
const GRAVEL = '#a9a398';
const STONE = '#aaa59a'; // socles de parement gris
const WARM = '#cdbb98'; // socles de pierre côté parc
const BRONZE = '#8a765a';
const GOLD = '#cfa94c';
const SAGE = '#a8b39c';
const WOOD = '#a06a48';
const YELLOW = '#e3b440';
const MUSTARD = '#cfa648';
const SLATS = '#7d6650';

// [style, altitude du pied, volumes [hauteur, contour antihoraire [u, v]]]
const BUILDINGS = [
  ['lames', 12.9, [[39,[[-231.8,-4.9],[-232.7,-16.7],[-221.5,-22.2],[-211.5,-7.7],[-210.6,1.2],[-213.5,6.9],[-235.3,6.9]]],[41,[[-225.0,-9.9],[-213.0,-9.3],[-213.5,-0.2],[-225.5,-0.8]]],[23,[[-221.5,-22.2],[-207.9,-35.3],[-204.5,-35.1],[-204.8,-28.8],[-211.8,-20.1],[-203.4,-12.3],[-211.4,-7.9]]],[31,[[-204.8,-28.8],[-203.7,-49.8],[-186.5,-49.9],[-187.4,-27.9],[-197.7,-12.6],[-200.9,-12.2],[-211.8,-20.1]]],[34,[[-198.5,-46.2],[-190.3,-45.8],[-191.0,-31.9],[-199.2,-32.3]]],[7,[[-186.7,-46.1],[-173.9,-45.5],[-174.4,-34.9],[-187.3,-35.5]]],[27,[[-173.8,-47.5],[-155.5,-46.5],[-156.5,-26.1],[-174.8,-27.0]]]]],
  ['raye', 13.8, [[20,[[-97.5,-4.8],[-79.5,-5.1],[-79.3,4.3],[-97.4,4.6]]],[22,[[-97.8,-24.6],[-79.8,-24.9],[-79.5,-5.1],[-97.5,-4.8]]],[28,[[-98.2,-44.9],[-82.6,-45.2],[-82.3,-24.9],[-97.8,-24.6]]],[27,[[-82.6,-44.6],[-59.4,-45.0],[-59.1,-26.5],[-82.3,-26.1]]],[30,[[-75.6,-38.4],[-66.4,-38.5],[-66.2,-30.9],[-75.5,-30.8]]]]],
  ['sauge', 13.9, [[18,[[-58.2,-6.9],[-42.0,-4.9],[-43.2,4.9],[-59.4,2.9]]],[21,[[-55.8,-25.7],[-39.5,-23.7],[-41.9,-4.9],[-58.2,-6.9]]],[27,[[-52.6,-45.4],[-35.8,-43.3],[-38.3,-23.5],[-55.1,-25.6]]]]],
  ['bois', 15.9, [[18,[[4.0,-6.6],[22.7,-3.7],[21.4,4.9],[2.7,2.0]]],[21,[[7.2,-26.9],[26.5,-24.0],[23.3,-3.6],[4.1,-6.6]]],[28,[[10.9,-45.5],[28.8,-42.8],[26.0,-24.0],[8.0,-26.8]]]]],
  ['lamelles', 17.0, [[20,[[42.3,-9.0],[63.4,-9.0],[63.4,1.2],[42.3,1.2]]],[25,[[42.6,-23.3],[63.4,-23.3],[63.4,-9.0],[42.6,-9.0]]],[29,[[32.9,-32.8],[34.8,-42.9],[63.1,-42.6],[63.4,-23.3],[34.4,-23.3]]],[31,[[38.8,-39.1],[57.8,-39.1],[57.7,-27.7],[38.8,-27.7]]]]],
  ['damier', 17.7, [[17,[[77.2,-10.9],[96.9,-10.9],[96.8,1.6],[77.1,1.6]]],[18,[[77.2,-21.0],[96.0,-21.0],[96.0,-10.9],[77.2,-10.9]]],[24,[[77.2,-40.6],[109.9,-40.5],[109.9,-21.0],[77.2,-21.0]]]]],
  ['bandeaux', 18.8, [[16,[[116.3,-11.6],[131.0,-11.6],[130.9,-0.3],[116.3,-0.4]]],[18,[[116.3,-18.6],[131.0,-18.5],[131.0,-11.6],[116.3,-11.6]]],[25,[[116.4,-38.5],[130.7,-38.5],[130.6,-18.5],[116.3,-18.6]]]]],
  ['mixte', 21.1, [[15,[[146.7,-7.9],[163.3,-7.5],[163.1,0.5],[146.6,0.1]]],[18,[[146.8,-14.2],[163.2,-13.8],[163.0,-7.5],[146.6,-7.9]]],[27,[[146.8,-38.6],[163.2,-38.2],[162.7,-13.8],[146.2,-14.2]]],[26,[[163.2,-38.2],[212.2,-37.1],[211.8,-20.9],[162.8,-22.0]]],[25,[[212.2,-37.1],[227.4,-36.7],[219.6,-17.6],[211.8,-18.4]]],[17,[[182.9,-12.7],[200.3,-12.3],[200.0,-0.9],[182.6,-1.3]]],[22,[[183.1,-21.6],[200.5,-21.2],[200.3,-12.3],[182.9,-12.7]]]]],
  ['parc', 13.9, [[16,[[-61.8,21.4],[-42.3,21.0],[-41.9,39.8],[-61.5,40.2]]],[19,[[-59.6,23.5],[-44.4,23.2],[-44.1,37.7],[-59.4,38.0]]]]],
  ['parc', 13.1, [[16,[[-96.9,21.9],[-76.8,21.6],[-76.5,40.5],[-96.6,40.8]]],[19,[[-94.7,24.1],[-78.9,23.8],[-78.7,38.3],[-94.5,38.6]]]]],
  ['parc', 16.8, [[15,[[7.0,20.0],[29.3,19.5],[29.7,37.7],[7.5,38.2]]],[18,[[9.2,22.1],[27.2,21.7],[27.5,35.6],[9.6,36.0]]]]],
  ['parc', 17.3, [[15,[[42.0,19.3],[64.2,19.0],[64.4,37.2],[42.2,37.5]]],[18,[[44.2,21.4],[62.1,21.2],[62.3,35.1],[44.3,35.3]]]]],
  ['parc', 18.9, [[12,[[77.2,19.7],[98.3,18.9],[99.0,36.4],[77.9,37.2]]],[15,[[79.5,21.7],[96.3,21.1],[96.8,34.3],[80.0,35.0]]]]],];

const at = ([u, v], h) => [u, h, -v];

/** Vrai si le point est dans le contour. */
function inside([u, v], ring) {
  let odd = false;
  ring.forEach(([a, b], i) => {
    const [c, d] = ring[(i + 1) % ring.length];
    if ((b > v) !== (d > v) && u < ((c - a) * (v - b)) / (d - b) + a) odd = !odd;
  });
  return odd;
}

/** Plan d'une façade : point à la fraction `k` du mur, écarté de `out` vers l'extérieur. */
function face(a, b) {
  const [du, dv] = [b[0] - a[0], b[1] - a[1]];
  const length = Math.hypot(du, dv);
  const [nu, nv] = [dv / length, -du / length];
  return {
    length,
    at: (k, h, out = 0) => at([a[0] + du * k + nu * out, a[1] + dv * k + nv * out], h),
  };
}

/** Panneau vertical posé sur la façade, entre les fractions k0 et k1. */
const patch = (shape, f, k0, k1, low, high, color, out = 0.05) =>
  shape.quad(f.at(k0, low, out), f.at(k1, low, out), f.at(k1, high, out), f.at(k0, high, out), color);

/** Balcon : dalle en saillie (dessus, dessous, chant) et garde-corps en bande. */
function balcony(shape, f, k0, k1, h, deep, rail, edge = WHITE, tall = 1) {
  shape.quad(f.at(k0, h, deep), f.at(k1, h, deep), f.at(k1, h, 0), f.at(k0, h, 0), ROOF);
  shape.quad(f.at(k0, h - 0.25, 0), f.at(k1, h - 0.25, 0), f.at(k1, h - 0.25, deep), f.at(k0, h - 0.25, deep), edge);
  patch(shape, f, k0, k1, h - 0.25, h, edge, deep);
  patch(shape, f, k0, k1, h, h + tall, rail, deep);
}

/** Joues d'un balcon, aux deux bouts d'une façade. */
function cheeks(shape, f, k0, k1, low, high, deep, color) {
  shape.quad(f.at(k0, low, 0), f.at(k0, low, deep), f.at(k0, high, deep), f.at(k0, high, 0), color);
  shape.quad(f.at(k1, low, deep), f.at(k1, low, 0), f.at(k1, high, 0), f.at(k1, high, deep), color);
}

// Chaque style habille un étage d'une travée : f façade, k0-k1 la travée, h plancher, i travée, n étage.
const STYLES = {
  lames: {
    wall: BRONZE, base: DARK, floors: 1,
    bay(shape, f, k0, k1, h, i, n, top, height) {
      const gold = height > 35; // la tour dorée
      patch(shape, f, k0, k1, h + 0.9, h + 2.5, DARK);
      balcony(shape, f, k0, k1, h, gold ? 0.9 : 0.6, gold ? GOLD : BRONZE, gold ? GOLD : SLATS);
    },
  },
  raye: {
    wall: '#dcdad4', base: STONE, floors: 2,
    bay(shape, f, k0, k1, h, i, n) {
      const shift = (i + n) % 2 ? 0.12 : -0.12;
      const [a, b] = [Math.max(0, k0 + shift * (k1 - k0)), Math.min(1, k1 + shift * (k1 - k0))];
      patch(shape, f, k0 + 0.15 * (k1 - k0), k1 - 0.15 * (k1 - k0), h + 0.1, h + 2.4, '#6c6d70');
      balcony(shape, f, a, b, h, (i + n) % 2 ? 1.3 : 0.6, WHITE);
    },
  },
  sauge: {
    wall: WHITE, base: STONE, floors: 2,
    bay(shape, f, k0, k1, h, i, n) {
      const w = k1 - k0;
      if ((i + n) % 3 === 0) patch(shape, f, k0, k1, h, h + FLOOR, SAGE, 0.03);
      patch(shape, f, k0 + 0.2 * w, k0 + 0.65 * w, h + 0.2, h + 2.4, GLASS);
      if (i % 2 === 0) balcony(shape, f, k0, k1, h, 1.1, RAIL, SAGE);
    },
  },
  bois: {
    wall: WHITE, base: STONE, floors: 2,
    bay(shape, f, k0, k1, h, i, n, top) {
      const w = k1 - k0;
      const crown = h + FLOOR * 1.5 > top;
      if (crown) patch(shape, f, k0, k1, h, top, WOOD, 0.03);
      patch(shape, f, k0 + 0.15 * w, k1 - 0.2 * w, h + 0.2, h + 2.4, GLASS);
      if (crown || i % 2 === 0) balcony(shape, f, k0, k1, h, crown ? 1.4 : 1.1, crown ? WOOD : DARK);
    },
  },
  lamelles: {
    wall: WHITE, base: STONE, floors: 2,
    bay(shape, f, k0, k1, h, i, n, top) {
      const w = k1 - k0;
      patch(shape, f, k0 + 0.06 * w, k1 - 0.06 * w, h + 0.1, h + 2.5, GLASS);
      balcony(shape, f, k0, k1, h, 0.9, RAIL);
      if (i % 2) return;
      // Claustras penchés, d'un étage à l'autre.
      for (let s = 0; s < 4; s += 1) {
        const k = k0 + w * (0.08 + s * 0.22);
        const lean = w * 0.12;
        const high = Math.min(h + FLOOR, top);
        shape.quad(f.at(k, h, 1), f.at(k + w * 0.05, h, 1), f.at(k + lean + w * 0.05, high, 1), f.at(k + lean, high, 1), '#77736a');
      }
    },
  },
  damier: {
    wall: WHITE, base: '#c9c8c2', floors: 2,
    bay(shape, f, k0, k1, h, i, n) {
      const w = (k1 - k0) / 3;
      for (let s = 0; s < 3; s += 1) {
        const k = k0 + s * w;
        const open = (i * 3 + s + n * 2) % 5;
        if (open === 0) {
          patch(shape, f, k, k + w * 0.95, h + 0.2, h + 2.7, YELLOW);
          patch(shape, f, k + w * 0.3, k + w * 0.8, h + 0.2, h + 2.3, DARK, 0.08);
          patch(shape, f, k, k + w * 0.95, h + 0.2, h + 1.2, RAIL, 0.12);
        } else if (open !== 3) patch(shape, f, k + w * 0.15, k + w * 0.75, h + 0.8, h + 2.4, DARK);
      }
    },
  },
  bandeaux: {
    wall: '#55565a', base: STONE, floors: 2,
    bay(shape, f, k0, k1, h, i, n) {
      const w = k1 - k0;
      balcony(shape, f, k0, k1, h, 1.2, DARK, WHITE, 0.9);
      patch(shape, f, k0 + 0.05 * w, k1 - 0.05 * w, h + 0.1, h + 2.4, GLASS);
      // Panneaux perforés blancs, en quinconce.
      if ((i + n) % 2) patch(shape, f, k0, k0 + 0.4 * w, h, h + 2.75, '#dedbd2', 1.23);
    },
  },
  mixte: {
    wall: WHITE, base: '#b9b7b0', floors: 2,
    bay(shape, f, k0, k1, h, i, n, top) {
      const w = (k1 - k0) / 2;
      if (i % 4 === 1) patch(shape, f, k0, k1, h, Math.min(h + FLOOR, top), MUSTARD, 0.03);
      for (let s = 0; s < 2; s += 1) {
        const k = k0 + s * w + w * ((n + s) % 2 ? 0.1 : 0.3);
        patch(shape, f, k, k + w * 0.55, h + 0.5, h + 2.5, DARK, 0.07);
      }
      if ((i + n) % 3 === 0) balcony(shape, f, k0, k1, h, 0.8, RAIL);
    },
  },
  parc: {
    wall: SLATS, base: WARM, floors: 2,
    bay(shape, f, k0, k1, h, i, n, top) {
      const w = k1 - k0;
      patch(shape, f, k0 + 0.12 * w, k0 + 0.6 * w, h + 0.1, h + 2.4, GLASS);
      // Lames verticales de bois sombre.
      for (const s of [0.68, 0.86]) patch(shape, f, k0 + s * w, k0 + (s + 0.07) * w, h, Math.min(h + FLOOR, top), '#4f4034', 0.12);
      balcony(shape, f, k0, k1, h, 1.2, (i + n) % 2 ? RAIL : SLATS, WHITE);
    },
  },
};

/** Murs d'un volume : seules les parties que les volumes voisins ne cachent pas, puis leur habillage. */
function walls(shape, style, foot, volume, others) {
  const [height, ring] = volume;
  ring.forEach((a, e) => {
    const b = ring[(e + 1) % ring.length];
    const whole = face(a, b);
    if (whole.length < 0.3) return;
    // Coupe l'arête aux sommets voisins, puis relève la hauteur cachée devant chaque morceau.
    const cuts = [0, 1];
    for (const [, other] of others) {
      for (const [u, v] of other) {
        const k = ((u - a[0]) * (b[0] - a[0]) + (v - a[1]) * (b[1] - a[1])) / whole.length ** 2;
        const off = Math.abs((u - a[0]) * (b[1] - a[1]) - (v - a[1]) * (b[0] - a[0])) / whole.length;
        if (off < 1 && k > 0.02 && k < 0.98) cuts.push(k);
      }
    }
    cuts.sort((x, y) => x - y);
    const parts = [];
    for (let c = 1; c < cuts.length; c += 1) {
      const [p, , q] = whole.at((cuts[c - 1] + cuts[c]) / 2, 0, 0.6);
      const hidden = Math.max(0, ...others.filter(([, r]) => inside([p, -q], r)).map(([h]) => h));
      if (hidden >= height) continue;
      const last = parts.at(-1);
      if (last && last.hidden === hidden && last.to === cuts[c - 1]) last.to = cuts[c];
      else parts.push({ from: cuts[c - 1], to: cuts[c], hidden });
    }
    for (const { from, to, hidden } of parts) {
      const top = foot + height;
      const low = hidden ? foot + hidden : foot - 2;
      const ground = foot + style.floors * FLOOR;
      const split = Math.min(Math.max(low, ground), top);
      if (split > low) patch(shape, whole, from, to, low, split, style.base, 0);
      patch(shape, whole, from, to, split, top, height > 35 ? GOLD : style.wall, 0);
      patch(shape, whole, from, to, top, top + 0.5, height > 35 ? GOLD : WHITE, 0.02); // acrotère
      const length = (to - from) * whole.length;
      if (length < 3) continue;
      // Rez-de-chaussée vitré.
      if (!hidden) patch(shape, whole, from + 0.08 * (to - from), to - 0.08 * (to - from), foot, foot + 2.6, GLASS, 0.04);
      const bays = Math.max(1, Math.round(length / BAY));
      for (let n = style.floors; n * FLOOR + 2.4 <= height; n += 1) {
        if (n * FLOOR < hidden) continue;
        for (let i = 0; i < bays; i += 1) {
          const k0 = from + ((to - from) * i) / bays;
          style.bay(shape, whole, k0, k0 + (to - from) / bays, foot + n * FLOOR, i + e, n, top, height);
        }
      }
    }
  });
}

/** Toit plat : découpe en triangles, rendus en quadrilatères dégénérés. */
function roof(shape, ring, h, color) {
  const points = ring.map(([u, v]) => new THREE.Vector2(u, v));
  for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(points, [])) {
    shape.quad(at(ring[i], h), at(ring[j], h), at(ring[k], h), at(ring[k], h), color);
  }
}

export function build() {
  const shape = new Facets({ stone: false, glow: 0.12 });
  for (const [name, foot, volumes] of BUILDINGS) {
    for (const volume of volumes) {
      const others = volumes.filter((o) => o !== volume);
      walls(shape, STYLES[name], foot, volume, others);
      roof(shape, volume[1], foot + volume[0], name === 'parc' ? GRAVEL : ROOF);
    }
  }
  return new THREE.Group().add(shape.mesh());
}
