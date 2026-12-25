// Façades en relief de l'Écusson : étages, travées, balcons et devantures relevés sur des photos de rue
// (voir tools/facades_ecusson.txt), puis construits en volume. Aucune photo n'est affichée, aucune enseigne reprise.
import * as THREE from '../vendor/three/three.module.min.js';
import { breathe } from './air.js';
import { Facets } from './monuments.js';

const FRONT = 0.24; // m ; la façade est posée devant le mur simple des données
const PANE = 0.04; // m ; recul des vitres, au fond des baies
/** Hauteur d'une balustrade de pierre au-dessus du mur. */
const PARAPET = 1.05;
const survey = fetch(new URL('facades-ecusson.json', import.meta.url)).then((r) => (r.ok ? r.json() : []), () => []);

/** Toujours le même tirage, de 0 à 1, pour une même fenêtre. */
const dice = (a, b) => { const v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return v - Math.floor(v); };

const shade = (color, by) => `#${new THREE.Color(color).multiplyScalar(by).getHexString()}`;

export class Front {
  constructor(parts, { at, way, street, long, top, tint }, seed) {
    Object.assign(this, { parts, at, way, street, long, top, tint, seed, holes: [] });
    // Le rendu fonce et jaunit la pierre : on part d'une teinte plus claire que la photo.
    this.tint = `#${new THREE.Color(tint).lerp(new THREE.Color('#f4f1ec'), 0.3).getHexString()}`;
  }

  /** Point de la façade : `x` le long du mur, `y` au-dessus de la rue, `d` vers la rue. */
  point(x, y, d) {
    const [ux, uz] = this.way;
    // La normale sort du mur ; z est compté vers le sud.
    return [this.at[0] + ux * x - uz * d, this.street + y, this.at[1] + uz * x + ux * d];
  }

  face(part, x0, x1, y0, y1, d, color) {
    this.parts[part].quad(this.point(x0, y0, d), this.point(x1, y0, d), this.point(x1, y1, d), this.point(x0, y1, d), color);
  }

  /** Moulure : une boîte sans dos. */
  block(part, x0, x1, y0, y1, d0, d1, color) {
    const p = (x, y, d) => this.point(x, y, d);
    const add = (...corners) => this.parts[part].quad(...corners, color);
    this.face(part, x0, x1, y0, y1, d1, color);
    add(p(x0, y1, d0), p(x1, y1, d0), p(x1, y1, d1), p(x0, y1, d1));
    add(p(x0, y0, d0), p(x1, y0, d0), p(x1, y0, d1), p(x0, y0, d1));
    add(p(x0, y0, d0), p(x0, y1, d0), p(x0, y1, d1), p(x0, y0, d1));
    add(p(x1, y0, d0), p(x1, y1, d0), p(x1, y1, d1), p(x1, y0, d1));
  }

  /** Baie percée dans le mur, avec ses tableaux ; `arch` : part haute en plein cintre. */
  hole(x0, x1, y0, y1, arch = false) {
    this.holes.push([x0, x1, y0, y1]);
    const inner = shade(this.tint, 0.82);
    const p = (x, y, d) => this.point(x, y, d);
    const wall = this.parts.wall;
    const rise = arch ? Math.min((x1 - x0) / 2, (y1 - y0) * 0.6) : 0;
    wall.quad(p(x0, y0, PANE), p(x0, y1 - rise, PANE), p(x0, y1 - rise, FRONT), p(x0, y0, FRONT), inner);
    wall.quad(p(x1, y0, PANE), p(x1, y1 - rise, PANE), p(x1, y1 - rise, FRONT), p(x1, y0, FRONT), inner);
    wall.quad(p(x0, y0, PANE), p(x1, y0, PANE), p(x1, y0, FRONT), p(x0, y0, FRONT), inner);
    if (!arch) {
      wall.quad(p(x0, y1, PANE), p(x1, y1, PANE), p(x1, y1, FRONT), p(x0, y1, FRONT), inner);
      return;
    }
    const steps = 10;
    const curve = (i) => {
      const a = Math.PI * (i / steps);
      return [(x0 + x1) / 2 - Math.cos(a) * (x1 - x0) / 2, y1 - rise + Math.sin(a) * rise];
    };
    for (let i = 0; i < steps; i += 1) {
      const [[xa, ya], [xb, yb]] = [curve(i), curve(i + 1)];
      wall.quad(p(xa, ya, FRONT), p(xb, yb, FRONT), p(xb, y1, FRONT), p(xa, y1, FRONT), this.tint);
      wall.quad(p(xa, ya, PANE), p(xb, yb, PANE), p(xb, yb, FRONT), p(xa, ya, FRONT), inner);
      // Archivolte en saillie autour de l'arc.
      const out = (x, y) => [(x0 + x1) / 2 + (x - (x0 + x1) / 2) * (1 + 0.36 / (x1 - x0)), y1 - rise + (y - y1 + rise) * (1 + 0.2 / rise)];
      const [[xc, yc], [xd, yd]] = [out(xa, ya), out(xb, yb)];
      wall.quad(p(xa, ya, FRONT + 0.06), p(xb, yb, FRONT + 0.06), p(xd, yd, FRONT + 0.06), p(xc, yc, FRONT + 0.06), shade(this.tint, 1.06));
      wall.quad(p(xc, yc, FRONT), p(xd, yd, FRONT), p(xd, yd, FRONT + 0.06), p(xc, yc, FRONT + 0.06), this.tint);
    }
  }

  /** Le mur, entre les baies. */
  wall() {
    const cuts = (list, end) => [...new Set([0, end, ...list].map((v) => Math.round(v * 1000) / 1000))].filter((v) => v >= 0 && v <= end).sort((a, b) => a - b);
    const rows = [-1, ...cuts(this.holes.flatMap((h) => [h[2], h[3]]), this.top)];
    for (let j = 1; j < rows.length; j += 1) {
      const middle = (rows[j - 1] + rows[j]) / 2;
      const open = this.holes.filter((h) => h[2] < middle && h[3] > middle).sort((a, b) => a[0] - b[0]);
      let from = 0;
      for (const [x0, x1] of open) {
        if (x0 > from + 0.001) this.face('wall', from, x0, rows[j - 1], rows[j], FRONT, this.tint);
        from = Math.max(from, x1);
      }
      if (from < this.long - 0.001) this.face('wall', from, this.long, rows[j - 1], rows[j], FRONT, this.tint);
    }
    // Joues, jusqu'au mur des données.
    for (const x of [0, this.long]) {
      this.parts.wall.quad(this.point(x, -1, 0), this.point(x, this.top, 0), this.point(x, this.top, FRONT), this.point(x, -1, FRONT), shade(this.tint, 0.9));
    }
  }

  window(x, { low, high, wide, with: options, balcony }, floor, index) {
    const [x0, x1] = [x - wide / 2, x + wide / 2];
    const arch = options.includes('a');
    this.hole(x0, x1, low, high, arch);
    const chance = dice(this.seed + floor * 17, index);
    this.face(chance > 0.62 ? 'lit' : 'glass', x0, x1, low, high, PANE, chance > 0.62 ? '#38342d' : '#2e353b');
    const wood = '#d9d5ca';
    const leaves = Math.max(2, Math.round(wide / 0.6));
    for (let i = 0; i <= leaves; i += 1) {
      const c = x0 + (wide * i) / leaves;
      this.face('trim', Math.max(x0, c - 0.045), Math.min(x1, c + 0.045), low, high, PANE + 0.03, wood);
    }
    for (const y of [low + 0.05, low + (high - low) * 0.4, low + (high - low) * 0.72, high - 0.05]) this.face('trim', x0, x1, y - 0.03, y + 0.03, PANE + 0.03, wood);

    // Encadrement et appui.
    const pale = shade(this.tint, 1.07);
    const open = options.includes('v');
    if (!arch) {
      this.block('wall', x0 - 0.16, x0, low, high, FRONT, FRONT + 0.05, pale);
      this.block('wall', x1, x1 + 0.16, low, high, FRONT, FRONT + 0.05, pale);
      this.block('wall', x0 - 0.16, x1 + 0.16, high, high + 0.2, FRONT, FRONT + 0.06, pale);
    }
    if (/p/i.test(options)) {
      this.block('wall', x0 - 0.28, x1 + 0.28, high + 0.3, high + 0.42, FRONT, FRONT + 0.26, pale);
      this.block('wall', x0 - 0.2, x0 - 0.02, high + 0.02, high + 0.3, FRONT, FRONT + 0.16, pale);
      this.block('wall', x1 + 0.02, x1 + 0.2, high + 0.02, high + 0.3, FRONT, FRONT + 0.16, pale);
    }
    if (options.includes('P')) { // fronton triangulaire sur la corniche
      const [a, b, y] = [x0 - 0.28, x1 + 0.28, high + 0.42];
      const p = (at, up, d) => this.point(at, up, d);
      this.parts.wall.quad(p(a, y, FRONT + 0.14), p(b, y, FRONT + 0.14), p(x, y + 0.5, FRONT + 0.14), p(x, y + 0.5, FRONT + 0.14), this.tint);
      for (const end of [a, b]) {
        this.parts.wall.quad(p(end, y, FRONT), p(x, y + 0.5, FRONT), p(x, y + 0.5, FRONT + 0.28), p(end, y, FRONT + 0.28), pale);
        this.parts.wall.quad(p(end, y, FRONT + 0.28), p(x, y + 0.5, FRONT + 0.28), p(x, y + 0.38, FRONT + 0.28), p(end, y - 0.1, FRONT + 0.28), pale);
      }
    }
    if (!balcony && !options.includes('b')) this.block('wall', x0 - 0.2, x1 + 0.2, low - 0.12, low, FRONT, FRONT + 0.14, pale);

    if (open) { // volets entrouverts, chacun à son angle
      const color = ['#c9c4b6', '#bdbdb4', '#d3cdbf', '#a9b0ac'][Math.floor(dice(this.seed, 3) * 4)];
      [[x0, -1], [x1, 1]].forEach(([hinge, side], i) => {
        const angle = 0.12 + 0.75 * dice(this.seed + index, floor * 5 + i);
        const [across, out] = [Math.cos(angle) * (wide / 2) * side, Math.sin(angle) * (wide / 2)];
        const d = FRONT + 0.07;
        const p = (t, y) => this.point(hinge + across * t, y, d + out * t);
        this.parts.trim.quad(p(0, low + 0.04), p(1, low + 0.04), p(1, high - 0.04), p(0, high - 0.04), color, ['ribs', 0.4]);
      });
    }
    if (options.includes('t')) { // store de toile
      const p = (at, y, d) => this.point(at, y, d);
      this.parts.trim.quad(p(x0 - 0.1, high, FRONT + 0.05), p(x1 + 0.1, high, FRONT + 0.05), p(x1 + 0.1, high - 0.9, FRONT + 0.8), p(x0 - 0.1, high - 0.9, FRONT + 0.8), '#e6e2d6');
    }
    if (options.includes('b')) this.balcony(x0 - 0.3, x1 + 0.3, low, 0.42);
    if (options.includes('g')) this.rail(x0, x1, low, FRONT + 0.02, 0);
  }

  balcony(x0, x1, y, deep) {
    const pale = shade(this.tint, 1.05);
    this.block('wall', x0, x1, y - 0.17, y - 0.03, FRONT, FRONT + deep, pale);
    this.block('wall', x0 + 0.06, x1 - 0.06, y - 0.27, y - 0.17, FRONT, FRONT + deep * 0.7, pale);
    const count = Math.max(2, Math.round((x1 - x0) / 1.5) + 1);
    for (let i = 0; i < count; i += 1) { // consoles
      const x = x0 + 0.15 + ((x1 - x0 - 0.3) * i) / (count - 1);
      this.block('wall', x - 0.09, x + 0.09, y - 0.62, y - 0.27, FRONT, FRONT + deep * 0.5, pale);
    }
    this.rail(x0 + 0.04, x1 - 0.04, y, FRONT + deep - 0.05, deep - 0.05);
  }

  /** Garde-corps en fer forgé ; `back` : longueur des retours vers le mur. */
  rail(x0, x1, y, d, back) {
    const p = (x, h, at) => this.point(x, h, at);
    const run = (a, b, long) => {
      const iron = this.parts.iron;
      for (const [corner, u, v] of [[a(0), 0, 0], [b(0), long, 0], [b(1), long, 1], [a(0), 0, 0], [b(1), long, 1], [a(1), 0, 1]]) {
        iron.points.push(...corner);
        iron.uvs.push(u / 0.96, v);
      }
    };
    run((h) => p(x0, y + h, d), (h) => p(x1, y + h, d), x1 - x0);
    if (back) for (const x of [x0, x1]) run((h) => p(x, y + h, d), (h) => p(x, y + h, d - back), back);
    this.block('trim', x0, x1, y + 0.98, y + 1.03, d - 0.03, d + 0.03, '#25272a');
  }

  /** Balustrade de pierre au sommet, sur toute la longueur. */
  parapet() {
    const pale = shade(this.tint, 1.05);
    const [low, high] = [this.top, this.top + PARAPET];
    this.block('wall', 0, this.long, low, low + 0.18, FRONT - 0.3, FRONT + 0.06, pale);
    this.block('wall', 0, this.long, high - 0.18, high, FRONT - 0.3, FRONT + 0.08, pale);
    const count = Math.max(2, Math.round(this.long / 3.2) + 1);
    for (let i = 0; i < count; i += 1) {
      const x = 0.3 + ((this.long - 0.6) * i) / (count - 1);
      this.block('wall', x - 0.3, x + 0.3, low + 0.18, high - 0.18, FRONT - 0.28, FRONT + 0.05, pale);
    }
    for (let x = 0.75; x < this.long - 0.7; x += 0.34) this.face('wall', x - 0.08, x + 0.08, low + 0.18, high - 0.18, FRONT - 0.1, pale);
  }

  /** Colonne engagée, avec base et chapiteau. */
  column(x, low, high) {
    const pale = shade(this.tint, 1.06);
    const radius = 0.3;
    const turn = (i) => [x - Math.cos((Math.PI * i) / 8) * radius, FRONT + 0.12 + Math.sin((Math.PI * i) / 8) * radius];
    for (let i = 0; i < 8; i += 1) {
      const [[xa, da], [xb, db]] = [turn(i), turn(i + 1)];
      this.parts.wall.quad(this.point(xa, low + 0.4, da), this.point(xb, low + 0.4, db), this.point(xb, high - 0.6, db), this.point(xa, high - 0.6, da), pale);
    }
    this.block('wall', x - 0.42, x + 0.42, low, low + 0.4, FRONT, FRONT + 0.56, pale);
    this.block('wall', x - 0.34, x + 0.34, high - 0.6, high - 0.28, FRONT, FRONT + 0.48, pale);
    this.block('wall', x - 0.45, x + 0.45, high - 0.28, high, FRONT, FRONT + 0.6, pale);
  }

  shop([kind, x0, x1, high, color], index) {
    const lit = dice(this.seed + 5, index) > 0.25;
    const frame = (a, b, top) => {
      this.face(lit ? 'lit' : 'glass', a, b, 0, top, PANE, lit ? '#4a443a' : '#2a3036');
      const posts = Math.max(1, Math.round((b - a) / 1.3));
      for (let i = 0; i <= posts; i += 1) {
        const c = a + ((b - a) * i) / posts;
        this.face('trim', Math.max(a, c - 0.05), Math.min(b, c + 0.05), 0, top, PANE + 0.04, shade(color, 0.8));
      }
      this.face('trim', a, b, 0, 0.4, PANE + 0.04, color);
      if (top > 2.7) this.face('trim', a, b, 2.3, 2.4, PANE + 0.04, shade(color, 0.8));
    };
    if (kind === 'D') { // porte à deux vantaux, avec imposte
      this.hole(x0, x1, 0, high);
      this.face('trim', x0, x1, 0, high, PANE, shade(color, 0.8));
      const middle = (x0 + x1) / 2;
      for (const [a, b] of [[x0 + 0.08, middle - 0.03], [middle + 0.03, x1 - 0.08]]) {
        this.block('trim', a, b, 0.05, high * 0.42, PANE, PANE + 0.05, color);
        this.block('trim', a, b, high * 0.46, high * 0.78, PANE, PANE + 0.05, color);
      }
      this.face('glass', x0 + 0.08, x1 - 0.08, high * 0.82, high - 0.08, PANE + 0.02, '#2e353b');
      this.block('wall', x0 - 0.2, x0, 0, high, FRONT, FRONT + 0.07, shade(this.tint, 1.05));
      this.block('wall', x1, x1 + 0.2, 0, high, FRONT, FRONT + 0.07, shade(this.tint, 1.05));
      this.block('wall', x0 - 0.28, x1 + 0.28, high, high + 0.25, FRONT, FRONT + 0.14, shade(this.tint, 1.05));
      return;
    }
    if (kind === 'K') { // devanture de bois en applique
      const edge = 0.35;
      const count = Math.max(1, Math.round((x1 - x0) / 3));
      const wide = (x1 - x0 - edge * (count + 1)) / count;
      const top = high - 0.75;
      for (let i = 0; i < count; i += 1) {
        const a = x0 + edge + i * (wide + edge);
        this.hole(a, a + wide, 0, top);
        frame(a, a + wide, top);
      }
      for (let i = 0; i <= count; i += 1) {
        const a = x0 + i * (wide + edge);
        this.block('trim', a, a + edge, 0, top, FRONT, FRONT + 0.12, color);
      }
      this.block('trim', x0, x1, top, high - 0.12, FRONT, FRONT + 0.14, color);
      this.block('trim', x0 - 0.06, x1 + 0.06, high - 0.12, high, FRONT, FRONT + 0.3, shade(color, 1.25));
      return;
    }
    this.hole(x0, x1, 0, high, kind === 'A');
    frame(x0, x1, high);
    if (kind === 'S') this.block('trim', x0 - 0.1, x1 + 0.1, high, high + 0.42, FRONT, FRONT + 0.1, color);
  }

  build({ floors, bands, shops, columns, balustrade }) {
    shops.forEach((shop, i) => this.shop(shop, i));
    floors.forEach((floor, i) => {
      floor.at.forEach((x, j) => this.window(x, floor, i, j));
      if (floor.balcony) this.balcony(...floor.balcony, floor.low, 0.62);
    });
    this.wall();
    if (balustrade) this.parapet();
    for (const x of columns?.at ?? []) this.column(x, columns.low, columns.high);
    const pale = shade(this.tint, 1.05);
    for (const y of bands) if (y < this.top - 0.6) this.block('wall', 0, this.long, y - 0.1, y + 0.1, FRONT, FRONT + 0.1, pale);
    // Corniche en trois ressauts, sous l'égout du toit.
    this.block('wall', 0, this.long, this.top - 0.55, this.top - 0.35, FRONT, FRONT + 0.12, pale);
    this.block('wall', 0, this.long, this.top - 0.35, this.top - 0.15, FRONT, FRONT + 0.26, pale);
    this.block('wall', 0, this.long, this.top - 0.15, this.top + 0.04, FRONT, FRONT + 0.42, pale);
    if (this.long > 5) this.block('trim', 0.08, 0.19, 0, this.top - 0.5, FRONT, FRONT + 0.13, '#9a968c'); // descente d'eau
  }
}

/** Le bas des rues étroites reçoit moins de ciel que les étages. */
function dim(facets, heights) {
  const { colors } = facets;
  for (let i = 0; i < colors.length; i += 1) colors[i] *= 0.7 + 0.3 * Math.min(1, Math.max(0, heights[Math.floor(i / 3)] / 13));
}

/** Ferronnerie d'un mètre de haut, dessinée pour la maquette. */
function ironwork() {
  const pen = Object.assign(document.createElement('canvas'), { width: 128, height: 128 }).getContext('2d');
  Object.assign(pen, { strokeStyle: '#fff', lineWidth: 5 });
  for (const y of [8, 104]) { pen.beginPath(); pen.moveTo(0, y); pen.lineTo(128, y); pen.stroke(); }
  for (let x = 8; x < 128; x += 16) { pen.beginPath(); pen.moveTo(x, 0); pen.lineTo(x, 128); pen.stroke(); }
  pen.lineWidth = 4;
  for (const x of [32, 96]) { pen.beginPath(); pen.arc(x, 56, 21, 0, Math.PI * 2); pen.stroke(); pen.beginPath(); pen.arc(x, 56, 9, 0, Math.PI * 2); pen.stroke(); }
  const map = new THREE.CanvasTexture(pen.canvas);
  map.wrapS = THREE.RepeatWrapping;
  map.anisotropy = 8;
  return map;
}

/** Garde-corps en fer forgé, découpés dans un motif. */
export function railings(iron) {
  const shape = new THREE.BufferGeometry();
  shape.setAttribute('position', new THREE.Float32BufferAttribute(iron.points, 3));
  shape.setAttribute('uv', new THREE.Float32BufferAttribute(iron.uvs, 2));
  shape.computeVertexNormals();
  const map = ironwork();
  const material = breathe(new THREE.MeshLambertMaterial({ color: '#25272a', alphaMap: null, map, alphaTest: 0.35, side: THREE.DoubleSide }), 'ferronnerie');
  material.userData.maps = [map];
  const rails = new THREE.Mesh(shape, material);
  rails.receiveShadow = true;
  return rails;
}

/** Façades d'un quartier ; `locate` donne x et z d'un point en Lambert 93. */
export async function facadesIn(contains, locate) {
  const found = (await survey).map((front) => ({ ...front, at: locate(...front.at), way: [front.way[0], -front.way[1]] }))
    .filter(({ at }) => contains(...at));
  if (!found.length) return [];
  const parts = {
    wall: new Facets({ stone: true, glow: 0.1 }), trim: new Facets({ glow: 0.06 }), glass: new Facets(), lit: new Facets({ glow: 14 }),
    iron: { points: [], uvs: [] },
  };
  const heights = { wall: [], trim: [] };
  found.forEach((front, i) => {
    new Front(parts, front, i + 1).build(front);
    for (const name of ['wall', 'trim']) {
      const { points } = parts[name];
      for (let k = heights[name].length; k < points.length / 3; k += 1) heights[name].push(points[k * 3 + 1] - front.street);
    }
  });
  dim(parts.wall, heights.wall);
  dim(parts.trim, heights.trim);
  const meshes = ['wall', 'trim', 'glass', 'lit'].map((name) => parts[name].mesh());
  meshes[2].castShadow = false;
  meshes[3].castShadow = false;

  return [...meshes, railings(parts.iron)];
}
