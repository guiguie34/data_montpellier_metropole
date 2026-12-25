// Outils communs pour modéliser un lieu en peu de lignes : volumes, toits, façades percées, colonnes.
// Repère d'un lieu : u vers la droite, v vers la gauche de u, y en altitude IGN ; un point 3D est [u, y, -v].
import * as THREE from '../vendor/three/three.module.min.js';
import { Front, railings } from './facades.js';
import { Facets } from './monuments.js';

const around = (plan) => {
  // Toujours dans le sens direct vu du ciel : murs tournés vers l'extérieur.
  const area = plan.reduce((sum, [u, v], i) => {
    const [a, b] = plan[(i + 1) % plan.length];
    return sum + u * b - a * v;
  }, 0);
  return area > 0 ? plan : [...plan].reverse();
};

export class Atelier {
  /** `stone` : assises de pierre sur `wall` ; `glow` : éclairage nocturne des murs. */
  constructor({ stone = true, glow = 0.25 } = {}) {
    this.parts = {
      wall: new Facets({ stone, glow }), trim: new Facets({ glow: 0.08 }), glass: new Facets(),
      lit: new Facets({ glow: 14 }), iron: { points: [], uvs: [] },
    };
    this.count = 0;
  }

  /** Boîte droite, tournée de `turn` degrés autour de son centre. */
  box([u, v], long, deep, low, high, color, { turn = 0, part = 'trim' } = {}) {
    const [c, s] = [Math.cos(turn * Math.PI / 180), Math.sin(turn * Math.PI / 180)];
    const at = (a, b) => [u + a * c - b * s, v + a * s + b * c];
    return this.volume([at(-long / 2, -deep / 2), at(long / 2, -deep / 2), at(long / 2, deep / 2), at(-long / 2, deep / 2)], low, high, color, { part });
  }

  /** Volume à toit plat, d'après son contour [[u, v], …]. `roof` : couleur du toit, ou false. */
  volume(plan, low, high, color, { roof = color, part = 'wall' } = {}) {
    const ring = around(plan);
    ring.forEach(([u, v], i) => {
      const [a, b] = ring[(i + 1) % ring.length];
      this.parts[part].quad([u, low, -v], [a, low, -b], [a, high, -b], [u, high, -v], color);
    });
    if (roof) this.flat(ring, high, roof, part === 'wall' ? 'trim' : part);
    return this;
  }

  /** Surface horizontale, contour quelconque. */
  flat(plan, y, color, part = 'trim') {
    const ring = around(plan);
    for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(ring.map((p) => new THREE.Vector2(...p)), [])) {
      const [p, q, r] = [ring[a], ring[b], ring[c]].map(([u, v]) => [u, y, -v]);
      this.parts[part].quad(p, q, r, r, color);
    }
    return this;
  }

  /** Toit à quatre pans (ou deux, `gable`) sur un rectangle [centre], long × large, tourné de `turn` degrés. */
  hip([u, v], long, deep, low, high, color, { turn = 0, over = 0.4, gable = false } = {}) {
    const [c, s] = [Math.cos(turn * Math.PI / 180), Math.sin(turn * Math.PI / 180)];
    const at = (a, b, y) => [u + a * c - b * s, y, -(v + a * s + b * c)];
    const [l, d] = [long / 2 + over, deep / 2 + over];
    const end = gable ? l : Math.max(0, l - d); // demi-longueur du faîte
    const f = this.parts.trim;
    f.quad(at(-l, -d, low), at(l, -d, low), at(end, 0, high), at(-end, 0, high), color);
    f.quad(at(l, d, low), at(-l, d, low), at(-end, 0, high), at(end, 0, high), color);
    for (const side of [-1, 1]) (gable ? this.parts.wall : f).quad(at(side * l, side * -d, low), at(side * l, side * d, low), at(side * end, 0, high), at(side * end, 0, high), gable ? '#e6dcc4' : color);
    return this;
  }

  /** Solide de révolution : `profile` = [[rayon, y], …] de bas en haut (tour, coupole, colonne, vase). */
  round([u, v], profile, color, { sides = 24, part = 'wall' } = {}) {
    const ring = ([r, y]) => Array.from({ length: sides }, (_, i) => [u + Math.cos((i / sides) * Math.PI * 2) * r, y, -v - Math.sin((i / sides) * Math.PI * 2) * r]);
    const rings = profile.map(ring);
    for (let k = 1; k < rings.length; k += 1) {
      for (let i = 0; i < sides; i += 1) {
        const j = (i + 1) % sides;
        this.parts[part].quad(rings[k - 1][i], rings[k - 1][j], rings[k][j], rings[k][i], color);
      }
    }
    return this;
  }

  /**
   * Aile de bâtiment le long d'une rue : de `from` à `to`, de gauche à droite vue de dehors, profonde de `deep`.
   * `front` et `back` : options de façade, ou une fonction de la longueur. Quatre ailes en carré forment une cour.
   */
  range(from, to, deep, low, street, top, ridge, tint, { tile = '#c99073', front, back, gable = false } = {}) {
    const long = Math.hypot(to[0] - from[0], to[1] - from[1]);
    const way = [(to[0] - from[0]) / long, (to[1] - from[1]) / long];
    const inside = ([u, v], d) => [u - way[1] * d, v + way[0] * d];
    const [far, near] = [inside(to, deep), inside(from, deep)];
    this.volume([from, to, far, near], low, top, tint, { roof: false });
    const [wide, thick, turn] = long >= deep ? [long, deep, 0] : [deep, long, 90];
    this.hip([(from[0] + far[0]) / 2, (from[1] + far[1]) / 2], wide, thick, top, ridge, tile, { turn: Math.atan2(way[1], way[0]) * 57.29578 + turn, gable });
    const ask = (options) => (typeof options === 'function' ? options(long) : options);
    if (front) this.facade(from, to, street, top, tint, ask(front));
    if (back) this.facade(far, near, street, top, tint, ask(back));
    return this;
  }

  /** Toit rampant sur un contour quelconque : pentes jusqu'au même contour réduit de `inset`, puis terrasson. */
  crown(plan, low, high, color, { inset = 0.45, over = 1.02 } = {}) {
    const ring = around(plan);
    const mid = ring.reduce(([a, b], [u, v]) => [a + u / ring.length, b + v / ring.length], [0, 0]);
    const scaled = (k) => ring.map(([u, v]) => [mid[0] + (u - mid[0]) * k, mid[1] + (v - mid[1]) * k]);
    const [outer, inner] = [scaled(over), scaled(inset)];
    outer.forEach(([u, v], i) => {
      const j = (i + 1) % ring.length;
      this.parts.trim.quad([u, low, -v], [outer[j][0], low, -outer[j][1]], [inner[j][0], high, -inner[j][1]], [inner[i][0], high, -inner[i][1]], color);
    });
    return this.flat(inner, high, color);
  }

  /** Fronton triangulaire posé sur un mur, de gauche à droite vu de dehors, épais de `depth` vers l'arrière. */
  gable(from, to, low, high, color, { depth = 0.6, front = 0.3 } = {}) {
    const long = Math.hypot(to[0] - from[0], to[1] - from[1]);
    const out = [(to[1] - from[1]) / long, -(to[0] - from[0]) / long];
    const at = ([u, v], y, d) => [u + out[0] * d, y, -(v + out[1] * d)];
    const top = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2];
    const wall = this.parts.wall;
    wall.quad(at(from, low, front), at(to, low, front), at(top, high, front), at(top, high, front), color);
    wall.quad(at(to, low, -depth), at(from, low, -depth), at(top, high, -depth), at(top, high, -depth), color);
    this.parts.trim.quad(at(from, low, -depth), at(from, low, front + 0.2), at(top, high, front + 0.2), at(top, high, -depth), color);
    this.parts.trim.quad(at(to, low, front + 0.2), at(to, low, -depth), at(top, high, -depth), at(top, high, front + 0.2), color);
    return this;
  }

  /** Mur-rideau : un vitrage et sa trame de montants, `columns` × `rows`, à 25 cm devant le volume. */
  curtain(from, to, low, high, columns, rows, { glass = '#5f7f92', frame = '#d9dcdd', wide = 0.12, part = 'glass' } = {}) {
    const long = Math.hypot(to[0] - from[0], to[1] - from[1]);
    const way = [(to[0] - from[0]) / long, (to[1] - from[1]) / long];
    const at = (s, y, d) => [from[0] + way[0] * s + way[1] * d, y, -(from[1] + way[1] * s - way[0] * d)];
    const pane = (f, x0, x1, y0, y1, d, color) => f.quad(at(x0, y0, d), at(x1, y0, d), at(x1, y1, d), at(x0, y1, d), color);
    pane(this.parts[part], 0, long, low, high, 0.25, glass);
    for (let i = 0; i <= columns; i += 1) { const x = (long * i) / columns; pane(this.parts.trim, x - wide / 2, x + wide / 2, low, high, 0.33, frame); }
    for (let j = 0; j <= rows; j += 1) { const y = low + ((high - low) * j) / rows; pane(this.parts.trim, 0, long, y - wide / 2, y + wide / 2, 0.34, frame); }
    return this;
  }

  column([u, v], low, high, radius, color) {
    return this.round([u, v], [[radius * 1.35, low], [radius * 1.35, low + radius * 0.5], [radius, low + radius * 0.6], [radius * 0.86, high - radius * 1.6], [radius * 1.3, high - radius * 0.5], [radius * 1.3, high]], color, { sides: 14 });
  }

  /**
   * Façade détaillée entre deux points [u, v], de gauche à droite vue de dehors ; `street` et `top` : altitudes.
   * Mètres au-dessus de la rue. Posée 24 cm devant le volume, qu'elle cache.
   * floors : [[bas, haut, largeur, axes|nombre, options, balcon?]] ; options : v volets, b balcon, g garde-corps,
   *   p corniche, P fronton, a cintre ; balcon : [x0, x1]. Un nombre répartit les baies également.
   * shops : [[genre, x0, x1, haut, couleur]] ; A arcade, S vitrine, D porte. bands : [hauteurs de bandeaux].
   * columns : { at, low, high } ; balustrade : vrai pour une balustrade au sommet.
   */
  facade(from, to, street, top, tint, { floors = [], shops = [], bands = [], columns, balustrade } = {}) {
    const long = Math.hypot(to[0] - from[0], to[1] - from[1]);
    const spread = (n) => Array.from({ length: n }, (_, i) => (long * (i + 0.5)) / n);
    this.count += 1;
    const front = {
      at: [from[0], -from[1]], way: [(to[0] - from[0]) / long, -(to[1] - from[1]) / long], long, street, top: top - street, tint,
      floors: floors.map(([low, high, wide, at, options = '', balcony]) => ({ low, high, wide, at: Array.isArray(at) ? at : spread(at), with: options, balcony })),
      shops, bands, columns, balustrade,
    };
    new Front(this.parts, front, this.count * 7).build(front);
    return this;
  }

  /** La même façade sur chaque côté d'un contour. `describe(longueur, rang)` rend les options, ou null pour un mur nu. */
  facades(plan, street, top, tint, describe) {
    const ring = around(plan);
    ring.forEach((p, i) => {
      const q = ring[(i + 1) % ring.length];
      const options = describe(Math.hypot(q[0] - p[0], q[1] - p[1]), i);
      if (options) this.facade(p, q, street, top, tint, options);
    });
    return this;
  }

  /** Le groupe fini, à rendre par `build()`. */
  done() {
    const group = new THREE.Group();
    for (const name of ['wall', 'trim', 'glass', 'lit']) {
      if (!this.parts[name].points.length) continue;
      const mesh = this.parts[name].mesh();
      mesh.castShadow = name === 'wall' || name === 'trim';
      group.add(mesh);
    }
    if (this.parts.iron.points.length) group.add(railings(this.parts.iron));
    return group;
  }
}
