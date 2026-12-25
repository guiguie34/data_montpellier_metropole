// Rames de Montpellier en volume, d'après les mesures et les livrées de ../drawings.js.
// Repère d'un module, en mètres : x vers l'arrière depuis son bout avant, y au-dessus du rail, z de côté.
import * as THREE from '../vendor/three/three.module.min.js';
import {
  BELLOWS, SHEET_WIDTH, TOP, TURNS, noseLine, paintFront, paintLivery, paintOpenings, plain, planOf, unrolled,
} from '../drawings.js';

// Teintes unies, dans une bande au bas de l'image.
const SWATCHES = { black: '#101216', bellows: '#23262b', roof: '#6f757b', box: '#9aa0a4', metal: '#4b5056', copper: '#8c8f8a', under: '#15171a' };
const swatchNames = Object.keys(SWATCHES);
const swatch = (plan, color) => [(swatchNames.indexOf(color) + 0.5) / SHEET_WIDTH, 0.22 / plan.height];

// ---------- Volume ----------

class Shape {
  constructor(plan) {
    this.plan = plan;
    this.positions = [];
    this.uvs = [];
    this.normals = [];
  }

  triangle(points, uvs, normals) {
    const [a, b, c] = points.map((p) => new THREE.Vector3(...p));
    const flat = normals ?? Array(3).fill(b.clone().sub(a).cross(c.clone().sub(a)).normalize().toArray());
    points.forEach((p, i) => {
      this.positions.push(...p);
      this.uvs.push(...uvs[i]);
      this.normals.push(...flat[i]);
    });
  }

  /** Quadrilatère d'une teinte unie. */
  plain(a, b, c, d, color) {
    const uv = swatch(this.plan, color);
    this.triangle([a, b, c], [uv, uv, uv]);
    this.triangle([a, c, d], [uv, uv, uv]);
  }

  /** Barreau droit entre deux points ; sert aussi de boîte. */
  beam(from, to, wide, tall, color) {
    const [a, b] = [new THREE.Vector3(...from), new THREE.Vector3(...to)];
    const way = b.clone().sub(a).normalize();
    const side = new THREE.Vector3(0, 1, 0).cross(way);
    if (side.lengthSq() < 0.01) side.set(0, 0, 1);
    side.normalize();
    const up = way.clone().cross(side).multiplyScalar(tall / 2);
    side.multiplyScalar(wide / 2);
    const corner = (p, s, u) => p.clone().addScaledVector(side, s).addScaledVector(up, u).toArray();
    const ends = [a, b].map((p) => [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([s, u]) => corner(p, s, u)));
    for (let i = 0; i < 4; i += 1) {
      const j = (i + 1) % 4;
      this.plain(ends[0][i], ends[0][j], ends[1][j], ends[1][i], color);
    }
    this.plain(...ends[0].toReversed(), color);
    this.plain(...ends[1], color);
  }

  /** Surface lisse à partir de rangées de points. */
  skin(rows, uvs) {
    const [tall, wide] = [rows.length, rows[0].length];
    const points = rows.map((row) => row.map((p) => new THREE.Vector3(...p)));
    const normals = rows.map((row) => row.map(() => new THREE.Vector3()));
    const faces = [];
    for (let i = 0; i + 1 < tall; i += 1) {
      for (let j = 0; j + 1 < wide; j += 1) {
        faces.push([[i, j], [i, j + 1], [i + 1, j + 1]], [[i, j], [i + 1, j + 1], [i + 1, j]]);
      }
    }
    for (const face of faces) {
      const [a, b, c] = face.map(([i, j]) => points[i][j]);
      const normal = b.clone().sub(a).cross(c.clone().sub(a));
      for (const [i, j] of face) normals[i][j].add(normal);
    }
    for (const row of normals) for (const normal of row) normal.normalize();
    for (const face of faces) {
      this.triangle(...[rows, uvs].map((grid) => face.map(([i, j]) => grid[i][j])), face.map(([i, j]) => normals[i][j].toArray()));
    }
  }

  build() {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    return geometry;
  }
}

const uvOf = (plan, car, along, height) => [
  (car.left + along) / SHEET_WIDTH, 1 - (car.top + TOP - height) / plan.height,
];

function wheel(shape, x) {
  const uv = swatch(shape.plan, 'metal');
  const around = Array.from({ length: 14 }, (_, i) => (i / 14) * Math.PI * 2);
  for (const side of [-1, 1]) {
    around.forEach((angle, i) => {
      const next = around[(i + 1) % around.length];
      const rim = (a) => [x + 0.3 * Math.cos(a), 0.3 + 0.3 * Math.sin(a), 1.02 * side];
      const face = [[x, 0.3, 1.02 * side], rim(angle), rim(next)];
      shape.triangle(side > 0 ? face : [face[0], face[2], face[1]], [uv, uv, uv]);
    });
  }
}

function pantograph(shape, x, roof) {
  const base = roof + 0.07;
  shape.beam([x - 0.9, base, 0], [x + 0.9, base, 0], 1.1, 0.12, 'metal');
  for (const z of [-0.42, 0.42]) {
    shape.beam([x + 0.75, base + 0.05, z * 0.6], [x - 0.75, base + 0.9, z], 0.06, 0.06, 'metal');
    shape.beam([x - 0.75, base + 0.9, z], [x + 0.35, base + 1.8, z], 0.045, 0.045, 'metal');
  }
  for (const gap of [0.2, 0.5]) shape.beam([x + gap, base + 1.83, -0.8], [x + gap, base + 1.83, 0.8], 0.07, 0.05, 'copper');
}

/** Un module complet : coque, toit et ses équipements, soufflets, roues. */
function moduleShape(plan, car) {
  const { section, nose } = plan;
  const { length, wheels } = car;
  const shape = new Shape(plan);
  const cab = car.kind !== 'middle';
  const roof = section.at(-1)[0];
  const [first, last] = [cab ? nose : BELLOWS, length - BELLOWS];
  const flat = [0, 0.5, 1].map((share) => first + (last - first) * share);

  if (cab) {
    const outline = section.map((level) => {
      const right = [...noseLine(plan, level), ...flat.slice(1).map((x) => [x, level[1]])];
      return [...right.toReversed().map(([x, z]) => [x, level[0], -z]), ...right.slice(1).map(([x, z]) => [x, level[0], z])];
    });
    const along = [...plan.wrap, ...flat.slice(1).map((x) => unrolled(plan, car, x))];
    const wrapped = [...along.toReversed(), ...along.slice(1)];
    shape.skin(outline, section.map(([height]) => wrapped.map((s) => uvOf(plan, car, s, height))));
  } else {
    for (const side of [-1, 1]) {
      const xs = side > 0 ? flat : flat.toReversed();
      shape.skin(
        section.map(([height, half]) => xs.map((x) => [x, height, half * side])),
        section.map(([height]) => xs.map((x) => uvOf(plan, car, x, height))),
      );
    }
  }

  // Toit creux entre les deux panneaux de rive, avec climatisation et coffres électriques.
  const front = cab ? nose - 0.15 : BELLOWS;
  const [edge, deck] = [section.at(-1)[1], roof - 0.24];
  for (const side of [-1, 1]) {
    const lip = [[front, roof, edge * side], [last, roof, edge * side], [last, deck, (edge - 0.08) * side], [front, deck, (edge - 0.08) * side]];
    shape.plain(...(side > 0 ? lip : lip.toReversed()), 'roof');
  }
  shape.plain([front, deck, edge], [last, deck, edge], [last, deck, -edge], [front, deck, -edge], 'roof');
  const box = (from, to, color) => shape.beam([from, roof - 0.05, 0], [to, roof - 0.05, 0], edge * 1.42, 0.36, color);
  if (cab) {
    // Casquette, à la teinte du haut du nez.
    const rim = noseLine(plan, section.at(-1));
    const ring = [...rim.toReversed().map(([x, z], i) => [x, z, -1, TURNS - i]), ...rim.slice(1).map(([x, z], i) => [x, z, 1, i + 1])];
    const uv = ring.map(([, , , i]) => uvOf(plan, car, plan.wrap[i], roof - 0.02));
    for (let i = 0; i + 1 < ring.length; i += 1) {
      const [a, b] = [ring[i], ring[i + 1]].map(([x, z, side]) => [x, roof, z * side]);
      shape.triangle([[nose, roof, 0], a, b], [uv[i], uv[i], uv[i + 1]], Array(3).fill([0, 1, 0]));
    }
    box(nose + 1.2, Math.min(last - 0.6, nose + 4), 'box');
    // Caméras de rétrovision.
    const [, wide] = section.find(([height]) => height >= 2.9);
    for (const side of [-1, 1]) {
      shape.beam([nose - 0.35, 2.92, (wide - 0.06) * side], [nose - 0.6, 2.9, (wide + 0.22) * side], 0.07, 0.08, 'black');
    }
  } else if (plan.pantograph === car.index) {
    pantograph(shape, length / 2, roof);
  } else {
    box(0.9, length - 0.9, plan.bogies.includes(car.index) ? 'metal' : 'box');
  }

  // Cloisons sombres au bout de la coque : on ne voit pas l'intérieur dans les courbes.
  for (const x of cab ? [last] : [first, last]) {
    for (let i = 0; i + 1 < section.length; i += 1) {
      const [[low, wide], [high, narrow]] = [section[i], section[i + 1]];
      shape.plain([x, low, -wide], [x, low, wide], [x, high, narrow], [x, high, -narrow], 'black');
    }
  }

  // Demi-soufflets : plis sombres, un peu en retrait.
  const folds = (from, to) => {
    for (let i = 0; i < 4; i += 1) {
      const [a, b] = [from + ((to - from) * i) / 4, from + ((to - from) * (i + 1)) / 4];
      shape.beam([a, 1.85, 0], [b, 1.85, 0], i % 2 ? 2.26 : 2.4, 2.95, 'bellows');
    }
  };
  if (!cab) folds(0, BELLOWS);
  folds(length - BELLOWS, length);

  shape.beam([cab ? 1.2 : 0.3, 0.3, 0], [length - 0.3, 0.3, 0], 2.1, 0.2, 'under');
  for (const x of wheels) wheel(shape, x);
  return shape.build();
}

const built = new Map();

/** Modules d'un modèle, de l'avant vers l'arrière ; la géométrie est partagée entre les rames. */
export function carsOf(model) {
  if (!built.has(model)) {
    const plan = planOf(model);
    built.set(model, {
      total: plan.total,
      cars: plan.cars.map((car) => ({
        start: car.start, length: car.length, reversed: car.kind === 'tail', geometry: moduleShape(plan, car),
      })),
    });
  }
  return built.get(model);
}

// ---------- Images ----------

/** Peint tous les modules sur une image ; `layers` ne contient que les couches voulues. */
function sheet(plan, scale, background, paint) {
  const canvas = Object.assign(document.createElement('canvas'), { width: SHEET_WIDTH * scale, height: Math.ceil(plan.height * scale) });
  const pen = canvas.getContext('2d');
  pen.fillStyle = background;
  pen.fillRect(0, 0, canvas.width, canvas.height);
  for (const car of plan.cars) {
    pen.save();
    pen.beginPath();
    pen.rect((car.left - 0.05) * scale, (car.top - 0.05) * scale, (car.width + 0.1) * scale, 3.65 * scale);
    pen.clip();
    pen.setTransform(scale, 0, 0, -scale, car.left * scale, (car.top + TOP) * scale);
    paint(pen, car);
    pen.restore();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.anisotropy = 8;
  return [texture, pen];
}

const lights = new Map();

/** Fenêtres de nuit et brillance : communes à toutes les rames d'un modèle. */
function lightsOf(model, scale) {
  if (!lights.has(model)) {
    const plan = planOf(model);
    const [emissiveMap] = sheet(plan, scale / 2, '#000', (night, car) => {
      paintOpenings(plan, car, '', { night });
      if (car.kind !== 'middle') paintFront(plan, car, { night });
    });
    const [specularMap] = sheet(plan, scale / 2, '#000', (shine, car) => {
      plain('#2a2a2a')(shine, car.width, TOP); // peinture vernie
      paintOpenings(plan, car, '', { shine });
      if (car.kind !== 'middle') paintFront(plan, car, { shine });
    });
    emissiveMap.colorSpace = THREE.SRGBColorSpace;
    lights.set(model, { emissiveMap, specularMap });
  }
  return lights.get(model);
}

/** Images d'une rame. `small` : définition réduite, pour les téléphones. */
export function texturesOf(model, livery, small) {
  const plan = planOf(model);
  const scale = small ? 40 : 73;
  const [map, pen] = sheet(plan, scale, '#000', (day, car) => {
    const cab = car.kind !== 'middle';
    paintLivery(day, plan, car, livery);
    paintOpenings(plan, car, livery, { day });
    if (cab) paintFront(plan, car, { day });
  });
  swatchNames.forEach((name, i) => {
    pen.fillStyle = SWATCHES[name];
    pen.fillRect(i * scale, (plan.height - 0.44) * scale, scale, 0.5 * scale);
  });
  map.colorSpace = THREE.SRGBColorSpace;
  return { map, ...lightsOf(model, scale) };
}

const signs = new Map();

/** Numéro de ligne à diodes, en haut du pare-brise. */
export function lineSign(model, name) {
  const { section, front } = planOf(model);
  if (!signs.has(name)) {
    const pen = Object.assign(document.createElement('canvas'), { width: 256, height: 64 }).getContext('2d');
    pen.fillStyle = '#0a0b0d';
    pen.fillRect(0, 0, 256, 64);
    pen.fillStyle = '#ffb648';
    pen.font = '600 54px Archivo, sans-serif';
    pen.textAlign = 'center';
    pen.textBaseline = 'middle';
    pen.fillText(name, 128, 35);
    const texture = new THREE.CanvasTexture(pen.canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    signs.set(name, new THREE.MeshBasicMaterial({ map: texture, fog: false }));
  }
  const height = front === 'bubble' || front === 'visor' ? 2.96 : 2.86;
  const above = section.findIndex(([level]) => level >= height);
  const [[low, , back], [high, , far]] = [section[above - 1], section[above]];
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.22), signs.get(name));
  // Posé sur la pente de la vitre, tourné vers l'avant.
  sign.position.set(back + ((far - back) * (height - low)) / (high - low) - 0.03, height, 0);
  sign.rotation.set(0, -Math.PI / 2, 0);
  sign.rotateX(-Math.atan2(far - back, high - low));
  return sign;
}
