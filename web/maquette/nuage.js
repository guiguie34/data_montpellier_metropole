// Le Nuage (Philippe Starck, 2014) : un bâtiment de béton sous une enveloppe de coussins d'ETFE gonflés.
// Plan et altitudes mesurés sur le LiDAR HD de l'IGN, dessin des coussins relevé sur des photos à 360° redressées.
// Repère : u le long du bâtiment, vers le nord ; v vers l'avenue ; h altitude ; en mètres.
import * as THREE from '../vendor/three/three.module.min.js';
import { breathe } from './air.js';
import { Facets, night } from './monuments.js';

const CONCRETE = '#d3cabb';
const RECESS = '#a39a8c';
const STEEL = '#b3babf';
const COPING = '#5b6167';
const LOUVER = '#80878d';
const ROOFING = '#d3ccc2';
const DUCTS = '#a9b4b9';
const GLASS = '#6f7d84';
const SIGNS = ['#7f979c', '#a98f7c', '#7d9187', '#94879b', '#a9827a', '#8593a6'];
const ROOMS = ['#e8dcc0', '#dfe3da', '#e9cf9e', '#cfdccb', '#e6d6c8'];

// Angles au ras du toit, dans le sens trigonométrique : l'avenue et le parc ne sont pas parallèles.
const CORNERS = [[-29.7, -7], [29.7, -10.15], [29.7, 10.45], [-29.7, 5.65]];
const FOOT = 11.4;
const GROUND = 12.7;
const BASE = 16.05; // bas des coussins
const TOP = 30.1;
const FLOORS = [BASE, 19.55, 23.1, 26.6];
const BOW = 0.35; // les montants sont eux-mêmes cintrés
const PUFF = 1; // flèche des plus grands coussins
const NODE = [1.2, 23.1]; // départ des joints sur les angles
const HIGH = [27, 20.1]; // milieu des ouïes, une travée sur deux
const LOW = [23.4, 17.05];
const HALF = 1.1; // demi-hauteur d'une ouïe
const BAYS = 6;

const at = ([u, v], h) => [u, h, -v];
const mix = (a, b, t) => a.map((x, i) => x + (b[i] - x) * t);
const far = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const bow = (h) => BOW * Math.sin((Math.PI * Math.min(Math.max(h - BASE, 0), TOP - BASE)) / (TOP - BASE));

/** Façade du n-ième côté : `place(s, h, out)` donne un point à l'abscisse s, à `out` mètres devant le nu. */
function side(n) {
  const outward = (k) => {
    const [a, b] = [CORNERS[k % 4], CORNERS[(k + 1) % 4]];
    return [(b[1] - a[1]) / far(a, b), (a[0] - b[0]) / far(a, b)];
  };
  const [before, normal, after] = [outward(n + 3), outward(n), outward(n + 1)];
  const [a, b] = [CORNERS[n], CORNERS[(n + 1) % 4]];
  const push = (p, other, d) => p.map((x, i) => x + (normal[i] + other[i]) * d);
  const length = far(a, b);
  return {
    length,
    place: (s, h, out = 0) => {
      const [from, to] = [push(a, before, bow(h)), push(b, after, bow(h))];
      return at(mix(from, to, s / length).map((x, i) => x + normal[i] * out), h);
    },
  };
}

/** Boîte posée contre une façade, de `back` à `front` mètres devant le nu. */
function box(shape, { place }, [s0, s1], [h0, h1], [back, front], color, face = color) {
  const p = (s, h, out) => place(s, h, out);
  shape.quad(p(s0, h0, front), p(s1, h0, front), p(s1, h1, front), p(s0, h1, front), face);
  shape.quad(p(s1, h0, front), p(s1, h0, back), p(s1, h1, back), p(s1, h1, front), color);
  shape.quad(p(s0, h0, back), p(s0, h0, front), p(s0, h1, front), p(s0, h1, back), color);
  shape.quad(p(s0, h1, front), p(s1, h1, front), p(s1, h1, back), p(s0, h1, back), color);
  shape.quad(p(s0, h0, back), p(s1, h0, back), p(s1, h0, front), p(s0, h0, front), color);
}

// ---------- Coussins ----------

/** Hauteur d'une ligne brisée [[s, h], …] à l'abscisse s. */
function height(line, s) {
  const k = Math.max(1, line.findIndex(([x]) => x >= s - 1e-6));
  const [[x0, h0], [x1, h1]] = [line[k - 1], line[k]];
  return h0 + ((h1 - h0) * (s - x0)) / (x1 - x0 || 1);
}

/** Coussins d'une longue façade, en nid d'abeille étiré : chacun s'étend entre deux lignes brisées. */
function honeycomb({ length }) {
  const x = (k) => (k * length) / BAYS;
  const cells = [];
  for (let k = 0; k <= BAYS; k += 1) {
    const [l, r] = [Math.max(k - 1, 0), Math.min(k + 1, BAYS)];
    const line = (outer, inner) => [[l, l === k ? inner : outer], ...(l < k && k < r ? [[k, inner]] : []), [r, r === k ? inner : outer]]
      .map(([n, h]) => [x(n), h]);
    if (k % 2) {
      cells.push([line(LOW[0] - HALF, HIGH[1] + HALF), line(LOW[0] + HALF, HIGH[0] - HALF)]);
      cells.push([line(BASE, BASE), line(LOW[1] + HALF, HIGH[1] - HALF)]);
    } else {
      cells.push([line(HIGH[0] - HALF, LOW[0] + HALF), line(TOP, TOP)]);
      cells.push([line(HIGH[1] - HALF, LOW[1] + HALF), line(HIGH[1] + HALF, LOW[0] - HALF)]);
    }
  }
  // Sur les angles, pas d'ouïe : les joints se rejoignent sur un court montant horizontal.
  const pinch = (line, floor) => line.flatMap(([s, h]) => {
    const edge = s < 0.01 ? 1 : s > length - 0.01 ? -1 : 0;
    if (!edge || h === TOP || h === BASE) return [[s, h]];
    const level = h > 19 ? NODE[1] : BASE + 0.15;
    const pair = [[s, level], [s + edge * NODE[0], level]];
    return floor || edge > 0 ? pair.sort((a, b) => a[0] - b[0]) : pair.reverse();
  });
  return cells.map(([low, high]) => [pinch(low), pinch(high)]);
}

/** Coussins d'un pignon : deux nœuds au milieu, joints en étoile vers les angles. */
function star({ length }) {
  const [near, level] = NODE;
  const middle = length / 2;
  const [up, down] = [26.3, 19.35];
  const flip = (line) => line.map(([s, h]) => [length - s, h]).reverse();
  const whole = (half) => [...half, ...flip(half)];
  const slim = middle - 0.35;
  const foot = [near, BASE + 0.15];
  const upper = [[[0, level], [near, level], [slim, up]], [[0, TOP], [slim, up]]];
  const lower = [[[0, BASE], foot, [slim, down]], [[0, level], [near, level], [slim, down]]];
  return [
    [whole([[0, TOP], [slim, up]]), [[0, TOP], [length, TOP]]],
    upper, upper.map(flip),
    [whole([[near, level], [slim, down]]), whole([[near, level], [slim, up]])],
    lower, lower.map(flip),
    [[[0, BASE], [length, BASE]], whole([[0, BASE], foot, [slim, down]])],
  ];
}

/** Surface gonflée d'un coussin, nulle sur ses joints ; normales calculées pour un ombrage continu. */
function pillow(skin, { place }, [low, high]) {
  const [from, to] = [low[0][0], low[low.length - 1][0]];
  const span = (s) => Math.max(height(high, s) - height(low, s), 0);
  const tallest = Math.max(...[...low, ...high].map(([s]) => span(s)));
  const spot = (x, y) => {
    const s = from + (to - from) * Math.min(Math.max(x, 0), 1);
    const t = Math.min(Math.max(y, 0), 1);
    const swell = Math.sqrt((span(s) / tallest) * (1 - Math.abs(2 * x - 1) ** 5 || 0)) * (1 - Math.abs(2 * t - 1) ** 2.3);
    return new THREE.Vector3(...place(s, height(low, s) + span(s) * t, 0.04 + PUFF * Math.min(1, tallest / 4.6) * (swell || 0)));
  };
  const [nx, ny] = [Math.max(8, Math.round((to - from) / 0.9)), 10];
  const grid = [];
  for (let i = 0; i <= nx; i += 1) {
    for (let j = 0; j <= ny; j += 1) {
      const [x, y] = [i / nx, j / ny];
      const inside = [Math.min(Math.max(x, 0.03), 0.97), Math.min(Math.max(y, 0.02), 0.98)];
      const along = spot(inside[0] + 0.02, inside[1]).sub(spot(inside[0] - 0.02, inside[1]));
      const rise = spot(inside[0], inside[1] + 0.02).sub(spot(inside[0], inside[1] - 0.02));
      grid.push([spot(x, y).toArray(), along.cross(rise).normalize().toArray()]);
    }
  }
  const pick = (i, j) => grid[i * (ny + 1) + j];
  for (let i = 0; i < nx; i += 1) {
    for (let j = 0; j < ny; j += 1) {
      const [a, b, c, d] = [pick(i, j), pick(i + 1, j), pick(i + 1, j + 1), pick(i, j + 1)];
      for (const [point, normal] of [a, b, c, a, c, d]) {
        skin.points.push(...point);
        skin.normals.push(...normal);
      }
    }
  }
}

/** Reflets du ciel en haut de chaque coussin, du sol en bas, plus vifs et plus opaques en lumière rasante. */
function mirror(shader) {
  Object.assign(shader.uniforms, { night });
  shader.vertexShader = `varying vec3 vOut; varying vec3 vSight;\n${shader.vertexShader.replace('#include <fog_vertex>', `#include <fog_vertex>
    vOut = mat3(modelMatrix) * normal;
    vSight = (modelMatrix * vec4(position, 1.0)).xyz - cameraPosition;`)}`;
  shader.fragmentShader = `varying vec3 vOut; varying vec3 vSight; uniform float night;
    ${shader.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      {
      vec3 sight = normalize(vSight);
      vec3 facing = normalize(vOut);
      float graze = pow(1.0 - abs(dot(sight, facing)), 2.0);
      float up = reflect(sight, facing).y;
      vec3 mirrored = mix(vec3(0.20, 0.19, 0.17), mix(vec3(0.72, 0.76, 0.80), vec3(0.26, 0.40, 0.60), smoothstep(0.05, 0.9, up)), smoothstep(-0.18, 0.12, up));
      totalEmissiveRadiance += mirrored * (0.28 + 0.5 * graze) * (1.0 - night);
      diffuseColor.a = min(1.0, diffuseColor.a + 0.35 * graze) * (1.0 - 0.4 * night);
      }`)}`;
}

/** ETFE translucide : reflets le jour, lueur des étages la nuit. */
function membrane({ points, normals }) {
  const shape = new THREE.BufferGeometry();
  shape.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  shape.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  const material = breathe(new THREE.MeshPhongMaterial({
    color: '#a9b2b8', specular: '#fff4e2', shininess: 38, emissive: '#ffe9cc', transparent: true, opacity: 0.7, depthWrite: false,
  }), 'etfe', mirror);
  const mesh = new THREE.Mesh(shape, material);
  mesh.receiveShadow = true;
  mesh.onBeforeRender = () => { material.emissiveIntensity = 0.3 * night.value; };
  return mesh;
}

/** Profilé qui suit une ligne brisée de la façade, cintrage compris. */
function seam(shape, { place }, line, wide = 0.15) {
  for (let k = 1; k < line.length; k += 1) {
    const [a, b] = [line[k - 1], line[k]];
    const steps = Math.max(1, Math.round(Math.abs(b[1] - a[1]) / 2));
    for (let i = 0; i < steps; i += 1) {
      const [p, q] = [mix(a, b, i / steps), mix(a, b, (i + 1) / steps)];
      if (far(p, q) > 0.05) shape.beam(place(...p, 0.06), place(...q, 0.06), wide, wide, STEEL);
    }
  }
}

/** Ouïe de ventilation : caisson clair, lames sombres. */
function louver(shape, wall, s, h, half = HALF, wide = 0.5) {
  box(shape, wall, [s - wide, s + wide], [h - half, h + half], [-0.1, 0.62], DUCTS);
  const blades = Math.round(half * 8);
  for (let i = 0; i < blades; i += 1) {
    const low = h - half + 0.12 + (i * (2 * half - 0.24)) / blades;
    const p = (x, y, out) => wall.place(s + x * (wide - 0.1), y, out);
    shape.quad(p(-1, low, 0.68), p(1, low, 0.68), p(1, low + 0.2, 0.63), p(-1, low + 0.2, 0.63), i % 2 ? LOUVER : COPING);
  }
}

function envelope(shape, skin, wall, long, parkSide) {
  const cells = long ? honeycomb(wall) : star(wall);
  for (const cell of cells) {
    pillow(skin, wall, cell);
    if (cell[0][0][1] !== BASE || cell[0].length > 2) seam(shape, wall, cell[0]);
  }
  seam(shape, wall, [[0, BASE], [0, TOP]], 0.3);
  seam(shape, wall, [[0, BASE], [wall.length, BASE]], 0.32);
  shape.beam(wall.place(-0.1, TOP + 0.08), wall.place(wall.length + 0.1, TOP + 0.08), 0.5, 0.3, COPING);
  if (!long) return;
  for (let k = 1; k < BAYS; k += 1) {
    const s = (k * wall.length) / BAYS;
    if (k % 2) seam(shape, wall, [[s, HIGH[0] + HALF], [s, TOP]]);
    for (const h of k % 2 ? HIGH : LOW) {
      // Côté parc, une baie large remplace la dernière ouïe avant le pignon sud.
      if (parkSide && k === 1 && h === HIGH[1]) louver(shape, wall, s, h, 0.75, 1.9);
      else louver(shape, wall, s, h);
    }
  }
}

// ---------- Bâtiment ----------

/** Étages derrière l'enveloppe : nez de dalles, allèges de béton et pièces éclairées. */
function storeys(shape, rooms, wall, seed) {
  const [inset, count] = [-1.9, Math.round(wall.length / 3.3)];
  const s = (i) => 1.9 + ((wall.length - 3.8) * i) / count;
  FLOORS.forEach((floor, level) => {
    const ceiling = FLOORS[level + 1] ?? TOP;
    box(shape, wall, [0.5, wall.length - 0.5], [floor - 0.3, floor], [inset, -0.55], CONCRETE);
    for (let i = 0; i < count; i += 1) {
      const solid = (i * 5 + level * 3 + seed) % 7 === 0;
      const p = (x, h) => wall.place(x, h, inset);
      const [a, b] = [s(i), s(i + 1)];
      shape.quad(p(a, floor), p(b, floor), p(b, floor + 0.8), p(a, floor + 0.8), RECESS);
      (solid ? shape : rooms).quad(p(a, floor + 0.8), p(b, floor + 0.8), p(b, ceiling - 0.3), p(a, ceiling - 0.3), solid ? RECESS : ROOMS[(i * 3 + level * 2 + seed) % ROOMS.length]);
      box(shape, wall, [a - 0.14, a + 0.14], [floor, ceiling - 0.3], [inset, inset + 0.3], CONCRETE);
    }
  });
}

/** Cadre de béton et sa vitrine. */
function portal(shape, glass, wall, [s0, s1], color) {
  const rim = 0.28;
  const [low, high] = [GROUND + 0.35, BASE - 0.5];
  box(shape, wall, [s0, s1], [FOOT, low], [-1.6, 0.05], CONCRETE);
  box(shape, wall, [s0, s1], [high, BASE - 0.15], [-1.6, 0.05], CONCRETE);
  box(shape, wall, [s0, s0 + rim], [low, high], [-1.6, 0.05], CONCRETE);
  box(shape, wall, [s1 - rim, s1], [low, high], [-1.6, 0.05], CONCRETE);
  const p = (s, h) => wall.place(s, h, -0.12);
  const [a, b] = [s0 + rim, s1 - rim];
  glass.quad(p(a, low), p(b, low), p(b, low + 0.7), p(a, low + 0.7), GLASS);
  glass.quad(p(a, low + 0.7), p(b, low + 0.7), p(b, high), p(a, high), color);
}

/** Fond en retrait, vitré ou non, avec ses montants. */
function recess(shape, target, wall, [s0, s1], color) {
  const p = (s, h) => wall.place(s, h, -1.5);
  target.quad(p(s0, FOOT), p(s1, FOOT), p(s1, BASE), p(s0, BASE), color);
  for (let s = s0 + 1.1; s < s1 - 0.4; s += 1.1) shape.beam(p(s, GROUND), p(s, BASE - 0.2), 0.09, 0.12, STEEL);
  shape.beam(p(s0, GROUND + 2.3), p(s1, GROUND + 2.3), 0.12, 0.09, STEEL);
}

/** Rez-de-chaussée des longs côtés : neuf vitrines encadrées, à intervalle égal. */
function shops(shape, glass, wall) {
  const pitch = wall.length / 9;
  recess(shape, glass, wall, [1.2, wall.length - 1.2], GLASS);
  for (const s of [0, wall.length - 1.3]) box(shape, wall, [s, s + 1.3], [FOOT, BASE - 0.15], [-1.6, 0], CONCRETE);
  for (let i = 0; i < 9; i += 1) portal(shape, glass, wall, [(i + 0.5) * pitch - 1.6, (i + 0.5) * pitch + 1.6], SIGNS[(i * 2) % SIGNS.length]);
}

/** Pignon nord, vers le bassin : murs pleins, deux vitrines et l'entrée. */
function northGable(shape, glass, wall) {
  recess(shape, glass, wall, [4, 17.5], GLASS);
  for (const span of [[0, 4.4], [14, 17.3], [17.3, wall.length]]) {
    box(shape, wall, span, [FOOT, BASE - 0.15], [-1.6, span[0] === 14 ? -0.6 : 0], CONCRETE);
  }
  portal(shape, glass, wall, [4.4, 7.4], GLASS);
  portal(shape, glass, wall, [10.7, 13.9], GLASS);
}

/** Pignon sud : locaux techniques aux portes métalliques, un panneau vers l'avenue. */
function southGable(shape, glass, wall) {
  box(shape, wall, [0, wall.length], [FOOT, BASE - 0.15], [-1.6, -0.25], CONCRETE);
  portal(shape, glass, wall, [1.7, 4.4], SIGNS[4]);
  for (const s of [4.8, 6.9, 9]) {
    box(shape, wall, [s, s + 1.9], [GROUND, BASE - 0.6], [-0.25, -0.08], DUCTS);
    for (let h = GROUND + 0.3; h < BASE - 0.8; h += 0.3) shape.beam(wall.place(s + 0.1, h, -0.05), wall.place(s + 1.8, h, -0.05), 0.05, 0.08, STEEL);
  }
}

function block(shape, [u0, u1], [v0, v1], [h0, h1], color, lid = color) {
  const ring = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % 4];
    shape.quad(at(a, h0), at(b, h0), at(b, h1), at(a, h1), color);
  });
  shape.quad(...ring.map((p) => at(p, h1)), lid);
}

function roof(shape) {
  shape.quad(...CORNERS.map((p) => at(p, TOP)), ROOFING);
  shape.quad(...CORNERS.map((p) => at(p, BASE - 0.15)).reverse(), RECESS); // sous-face, au-dessus des vitrines
  block(shape, [-29, -24], [-1.4, 4.2], [TOP, 31.55], LOUVER, DUCTS);
  block(shape, [21.4, 28.8], [-8.9, -4], [TOP, 31.55], LOUVER, DUCTS);
  block(shape, [-2.9, 2.6], [-6.8, -1.2], [TOP, 30.55], ROOFING, DUCTS);
  shape.beam(at([12, -1.5], TOP + 0.15), at([21.4, -5], TOP + 0.15), 0.25, 0.25, STEEL);
}

export function build() {
  const parts = { frame: new Facets({ glow: 0.1 }), glass: new Facets({ glow: 0.8 }) };
  const skin = { points: [], normals: [] };
  const walls = [0, 1, 2, 3].map(side);
  walls.forEach((wall, i) => {
    envelope(parts.frame, skin, wall, i % 2 === 0, i === 0);
    storeys(parts.frame, parts.glass, wall, i);
  });
  shops(parts.frame, parts.glass, walls[0]);
  northGable(parts.frame, parts.glass, walls[1]);
  shops(parts.frame, parts.glass, walls[2]);
  southGable(parts.frame, parts.glass, walls[3]);
  roof(parts.frame);
  const group = new THREE.Group();
  group.add(parts.frame.mesh(), parts.glass.mesh(), membrane(skin));
  return group;
}
