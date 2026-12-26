// MAN Lion's City 12 E en volume, d'après les mesures et les peintures de ../bus.js.
// Repère du bus, en mètres : x vers l'arrière depuis le pare-chocs avant, y au-dessus de la route,
// z vers la gauche dans le sens de marche (-z : côté droit, avec les trois portes).
import * as THREE from '../vendor/three/three.module.min.js';
import { BUS, knowsBus, paintNose, paintSide, paintTail, paintTop } from '../bus.js';

export { BUS, knowsBus };

// Mise en page de l'atlas en mètres : flanc droit, flanc gauche, toit, face avant, arrière et aplats.
const PAD = 0.2;
const ATLAS_W = BUS.length + BUS.width + 0.6;
const ATLAS_H = BUS.height * 2 + BUS.width + 0.8;
const REGIONS = {
  right: { left: 0.15, top: 0.15, w: BUS.length, h: BUS.height },
  left: { left: 0.15, top: 0.15 + BUS.height + PAD, w: BUS.length, h: BUS.height },
  top: { left: 0.15, top: 0.15 + (BUS.height + PAD) * 2, w: BUS.length, h: BUS.width },
  nose: { left: 0.15 + BUS.length + PAD, top: 0.15, w: BUS.width, h: BUS.height },
  tail: { left: 0.15 + BUS.length + PAD, top: 0.15 + BUS.height + PAD, w: BUS.width, h: BUS.height },
};

const SWATCHES = {
  tire: '#1b1e22',
  rim: '#c7ccd1',
  hub: '#262b30',
  well: '#0b0d10',
  roof: '#171a1f',
  grille: '#2b3038',
  mirror: '#eef1f4',
  lens: '#12151a',
  under: '#101216',
};
const SWATCH_SHINE = {
  tire: '#0c0c0c',
  rim: '#959595',
  hub: '#383838',
  well: '#050505',
  roof: '#222222',
  grille: '#282828',
  mirror: '#707070',
  lens: '#555555',
  under: '#080808',
};
const swatchNames = Object.keys(SWATCHES);
const SWATCH_ORIGIN = [0.15 + BUS.length + PAD, 0.15 + (BUS.height + PAD) * 2];
const SWATCH_STEP = 0.56;

const uvSide = (side, x, y) => {
  const r = REGIONS[side];
  return [(r.left + Math.max(0, Math.min(BUS.length, x))) / ATLAS_W, 1 - (r.top + r.h - Math.max(0, Math.min(BUS.height, y))) / ATLAS_H];
};
const uvEnd = (end, px, y) => {
  const r = REGIONS[end];
  return [(r.left + r.w / 2 + px) / ATLAS_W, 1 - (r.top + r.h - Math.max(0, Math.min(BUS.height, y))) / ATLAS_H];
};
const uvTop = (x, py) => {
  const r = REGIONS.top;
  return [(r.left + Math.max(0, Math.min(BUS.length, x))) / ATLAS_W, 1 - (r.top + r.h / 2 - py) / ATLAS_H];
};
const uvSwatch = (name) => {
  const i = swatchNames.indexOf(name);
  const [col, row] = [i % 4, Math.floor(i / 4)];
  return [(SWATCH_ORIGIN[0] + (col + 0.5) * SWATCH_STEP) / ATLAS_W, 1 - (SWATCH_ORIGIN[1] + (row + 0.5) * SWATCH_STEP) / ATLAS_H];
};

// ---------- Coupe et galbes de la caisse ----------

const HALF = BUS.width / 2;
const ARCH_Y = 1.08; // sommet de la bande découpée pour les passages de roues
const ROOF_Y = 3.22; // épaulement haut de la caisse, juste sous le dôme du toit
const CROWN = 0.06; // bombé du pavillon au milieu du toit

// [hauteur y, demi-largeur z, recul avant au centre, recul arrière au centre]
const LEVELS = [
  [BUS.floor, HALF - 0.05, 0.08, 0.08],
  [0.46, HALF, 0.00, 0.00],
  [ARCH_Y, HALF, 0.02, 0.00],
  [1.88, HALF - 0.005, 0.06, 0.00],
  [2.56, HALF - 0.015, 0.13, 0.00],
  [2.86, HALF - 0.04, 0.19, 0.02],
  [3.04, HALF - 0.11, 0.27, 0.06],
  [3.16, HALF - 0.22, 0.39, 0.14],
  [ROOF_Y, HALF - 0.35, 0.56, 0.25],
];

// Pare-brise bombé et coins avant arrondis ; arrière plus carré.
const frontX = (base, share) => base + 0.06 * share * share + 0.11 * share ** 5;
const rearX = (base, share) => BUS.length - base - 0.10 * share ** 5;

// Raccorde sans coupure les rubans des coins (x=0 et x=length) tout en gardant les portes et roues à leur cote exacte.
function sideTexX(x, xStart, xEnd) {
  const lead = 0.54;
  const tail = BUS.length - 0.28;
  if (x <= lead && xStart < lead) return ((x - xStart) / (lead - xStart)) * lead;
  if (x >= tail && xEnd > tail) return tail + ((x - tail) / (xEnd - tail)) * (BUS.length - tail);
  return x;
}

function interpLevel(y) {
  const i = Math.max(1, LEVELS.findIndex(([h]) => h >= y));
  const [a, b] = [LEVELS[i - 1], LEVELS[i]];
  const t = Math.max(0, Math.min(1, (y - a[0]) / (b[0] - a[0])));
  return a.map((v, k) => v + (b[k] - v) * t);
}

// ---------- Construction du maillage ----------

class MeshBuilder {
  constructor() {
    this.positions = [];
    this.normals = [];
    this.uvs = [];
  }

  triangle(points, uvs, normals) {
    const [a, b, c] = points.map((p) => new THREE.Vector3(...p));
    const flat = normals ?? Array(3).fill(b.clone().sub(a).cross(c.clone().sub(a)).normalize().toArray());
    for (let i = 0; i < 3; i += 1) {
      this.positions.push(...points[i]);
      this.normals.push(...flat[i]);
      this.uvs.push(...uvs[i]);
    }
  }

  quad(a, b, c, d, uvs, normals) {
    this.triangle([a, b, c], [uvs[0], uvs[1], uvs[2]], normals && [normals[0], normals[1], normals[2]]);
    this.triangle([a, c, d], [uvs[0], uvs[2], uvs[3]], normals && [normals[0], normals[2], normals[3]]);
  }

  plain(a, b, c, d, swatch) {
    const uv = uvSwatch(swatch);
    this.quad(a, b, c, d, [uv, uv, uv, uv]);
  }

  /** Grille lisse : (b-a) × (c-a) suit (+j) × (+i) pour l'orientation extérieure. */
  skin(rows, uvs) {
    const [tall, wide] = [rows.length, rows[0].length];
    const pts = rows.map((row) => row.map((p) => new THREE.Vector3(...p)));
    const norms = rows.map((row) => row.map(() => new THREE.Vector3()));
    const faces = [];
    for (let i = 0; i + 1 < tall; i += 1) {
      for (let j = 0; j + 1 < wide; j += 1) {
        faces.push([[i, j], [i, j + 1], [i + 1, j + 1]], [[i, j], [i + 1, j + 1], [i + 1, j]]);
      }
    }
    for (const face of faces) {
      const [a, b, c] = face.map(([i, j]) => pts[i][j]);
      const n = b.clone().sub(a).cross(c.clone().sub(a));
      for (const [i, j] of face) norms[i][j].add(n);
    }
    for (const row of norms) for (const n of row) n.normalize();
    for (const face of faces) {
      this.triangle(
        face.map(([i, j]) => rows[i][j]),
        face.map(([i, j]) => uvs[i][j]),
        face.map(([i, j]) => norms[i][j].toArray()),
      );
    }
  }

  /** Boîte orientée entre deux points (rétroviseurs, soubassement). */
  beam(from, to, wide, tall, swatch) {
    const [a, b] = [new THREE.Vector3(...from), new THREE.Vector3(...to)];
    const way = b.clone().sub(a).normalize();
    const side = new THREE.Vector3(0, 1, 0).cross(way);
    if (side.lengthSq() < 0.01) side.set(0, 0, 1);
    side.normalize().multiplyScalar(wide / 2);
    const up = way.clone().cross(side).normalize().multiplyScalar(tall / 2);
    const corner = (p, s, u) => p.clone().addScaledVector(side, s).addScaledVector(up, u).toArray();
    const ends = [a, b].map((p) => [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([s, u]) => corner(p, s, u)));
    for (let i = 0; i < 4; i += 1) {
      const j = (i + 1) % 4;
      this.plain(ends[0][i], ends[0][j], ends[1][j], ends[1][i], swatch);
    }
    this.plain(...ends[0].toReversed(), swatch);
    this.plain(...ends[1], swatch);
  }

  build() {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    return geometry;
  }
}

/** Bande basse d'un flanc, percée des deux passages de roues avec leurs garde-boue creusés. */
function addLowerFlank(mesh, side) {
  const key = side < 0 ? 'right' : 'left';
  const r = BUS.wheel;
  const arch = r + 0.09; // 0,57 m : jeu autour du pneu de 0,48 m
  const sin0 = (BUS.floor - r) / arch;
  const theta0 = Math.asin(sin0);
  const span = Math.sqrt(arch * arch - (BUS.floor - r) ** 2);
  const [y0, h0, f0, r0] = LEVELS[0];
  const [y1, h1, f1, r1] = LEVELS[1];
  const [y2, h2, f2, r2] = LEVELS[2];
  const zOf = (y) => (y <= y1 ? h0 + ((h1 - h0) * (y - y0)) / (y1 - y0) : h2) * side;

  const oriented = (a, b, c, d) => {
    const pts = side > 0 ? [a, b, c, d] : [a, d, c, b];
    mesh.quad(...pts, pts.map(([x, y]) => {
      const [, , fx, rx] = interpLevel(y);
      return uvSide(key, sideTexX(x, frontX(fx, 1), rearX(rx, 1)), y);
    }));
  };

  // Panneaux pleins : avant, milieu (entre essieux), arrière.
  const panels = [
    [[frontX(f0, 1), frontX(f1, 1), frontX(f2, 1)], [BUS.axles[0] - span, BUS.axles[0] - span, BUS.axles[0] - span]],
    [[BUS.axles[0] + span, BUS.axles[0] + span, BUS.axles[0] + span], [BUS.axles[1] - span, BUS.axles[1] - span, BUS.axles[1] - span]],
    [[BUS.axles[1] + span, BUS.axles[1] + span, BUS.axles[1] + span], [rearX(r0, 1), rearX(r1, 1), rearX(r2, 1)]],
  ];
  for (const [xsA, xsB] of panels) {
    oriented([xsA[0], y0, h0 * side], [xsB[0], y0, h0 * side], [xsB[1], y1, h1 * side], [xsA[1], y1, h1 * side]);
    oriented([xsA[1], y1, h1 * side], [xsB[1], y1, h1 * side], [xsB[2], y2, h2 * side], [xsA[2], y2, h2 * side]);
  }

  // Passages de roues : arc découpé dans le flanc + doublure intérieure sombre.
  const steps = 10;
  const depth = 0.38;
  for (const axle of BUS.axles) {
    const rim = [];
    for (let i = 0; i <= steps; i += 1) {
      const angle = Math.PI - theta0 - (i / steps) * (Math.PI - 2 * theta0);
      const x = axle + arch * Math.cos(angle);
      const y = r + arch * Math.sin(angle);
      rim.push([x, y, zOf(y)]);
    }
    const innerZ = (HALF - depth) * side;
    const centerIn = [axle, r, innerZ];
    const uvWell = uvSwatch('well');
    for (let i = 0; i < steps; i += 1) {
      const [p0, p1] = [rim[i], rim[i + 1]];
      oriented(p0, p1, [p1[0], y2, h2 * side], [p0[0], y2, h2 * side]);
      // Paroi courbe du passage de roue (tournée vers l'axe de la roue).
      const q0 = [p0[0], p0[1], innerZ];
      const q1 = [p1[0], p1[1], innerZ];
      const wall = side > 0 ? [p0, q0, q1, p1] : [p0, p1, q1, q0];
      mesh.plain(...wall, 'well');
      // Fond vertical du passage de roue (tourné vers l'extérieur).
      const back = side > 0 ? [centerIn, q1, q0] : [centerIn, q0, q1];
      mesh.triangle(back, [uvWell, uvWell, uvWell]);
    }
  }
}

/** Une roue de diamètre 0,96 m (pneu sombre, enjoliveur gris clair, moyeu sombre). */
function addWheel(mesh, axle, side) {
  const r = BUS.wheel;
  const rRim = r * 0.62;
  const rHub = r * 0.24;
  const zOut = (HALF - 0.04) * side;
  const zIn = (HALF - 0.34) * side;
  const segs = 16;
  const ring = (rad, z) => Array.from({ length: segs }, (_, i) => {
    const a = (i / segs) * Math.PI * 2;
    return [axle + rad * Math.cos(a), r + rad * Math.sin(a), z];
  });
  const outTire = ring(r, zOut);
  const inTire = ring(r, zIn);
  const outRim = ring(rRim, zOut + 0.015 * side);
  const outHub = ring(rHub, zOut + 0.025 * side);
  const centerOut = [axle, r, zOut + 0.03 * side];
  const centerIn = [axle, r, zIn];
  const [uvTire, uvHub] = [uvSwatch('tire'), uvSwatch('hub')];

  for (let i = 0; i < segs; i += 1) {
    const j = (i + 1) % segs;
    // Bande de roulement.
    const tread = side > 0 ? [outTire[i], inTire[i], inTire[j], outTire[j]] : [outTire[i], outTire[j], inTire[j], inTire[i]];
    mesh.plain(...tread, 'tire');
    // Flanc du pneu.
    const sidewall = side > 0 ? [outRim[i], outTire[i], outTire[j], outRim[j]] : [outRim[i], outRim[j], outTire[j], outTire[i]];
    mesh.plain(...sidewall, 'tire');
    // Enjoliveur gris clair.
    const rimFace = side > 0 ? [outHub[i], outRim[i], outRim[j], outHub[j]] : [outHub[i], outHub[j], outRim[j], outRim[i]];
    mesh.plain(...rimFace, 'rim');
    // Moyeu central.
    const hubFace = side > 0 ? [centerOut, outHub[i], outHub[j]] : [centerOut, outHub[j], outHub[i]];
    mesh.triangle(hubFace, [uvHub, uvHub, uvHub]);
    // Face intérieure du pneu.
    const backFace = side > 0 ? [centerIn, inTire[j], inTire[i]] : [centerIn, inTire[i], inTire[j]];
    mesh.triangle(backFace, [uvTire, uvTire, uvTire]);
  }
}

/** Coffre de batteries discret et profilé sur le toit, habillé par paintTop (grilles et trappes de nuit). */
function addRoofPack(mesh) {
  const sections = [
    [1.75, 3.24, 0.68],
    [2.25, 3.35, 0.80],
    [5.85, 3.36, 0.80],
    [6.15, 3.33, 0.78], // légère césure entre bloc batteries et climatisation
    [6.45, 3.36, 0.80],
    [10.1, 3.35, 0.80],
    [10.6, 3.24, 0.68],
  ];
  const baseY = ROOF_Y + 0.01;
  for (let i = 0; i + 1 < sections.length; i += 1) {
    const [x0, y0, w0] = sections[i];
    const [x1, y1, w1] = sections[i + 1];
    // Dessus (+y) : reprend les trappes vitrées et grilles peintes par paintTop.
    const top = [[x0, y0, -w0], [x0, y0, w0], [x1, y1, w1], [x1, y1, -w1]];
    mesh.quad(...top, top.map(([x, , z]) => uvTop(x, -z)));
    // Flanc gauche (+z).
    mesh.plain([x0, baseY, w0 + 0.06], [x1, baseY, w1 + 0.06], [x1, y1, w1], [x0, y0, w0], 'roof');
    // Flanc droit (-z).
    mesh.plain([x0, baseY, -(w0 + 0.06)], [x0, y0, -w0], [x1, y1, -w1], [x1, baseY, -(w1 + 0.06)], 'roof');
  }
  const [fx, fy, fw] = sections[0];
  mesh.plain([fx, baseY, -(fw + 0.06)], [fx, baseY, fw + 0.06], [fx, fy, fw], [fx, fy, -fw], 'roof');
  const [rx, ry, rw] = sections.at(-1);
  mesh.plain([rx, baseY, rw + 0.06], [rx, baseY, -(rw + 0.06)], [rx, ry, -rw], [rx, ry, rw], 'roof');
}

/** Rétroviseurs caméra (bras blancs et optique sombre) aux deux coins avant. */
function addCameraMirrors(mesh) {
  for (const side of [-1, 1]) {
    mesh.beam([0.46, 2.70, (HALF - 0.03) * side], [0.24, 2.67, (HALF + 0.24) * side], 0.08, 0.07, 'mirror');
    mesh.beam([0.24, 2.67, (HALF + 0.20) * side], [0.22, 2.57, (HALF + 0.24) * side], 0.06, 0.06, 'lens');
  }
}

/** Construit la géométrie complète du bus (< 2 000 triangles). */
export function buildBusGeometry() {
  const mesh = new MeshBuilder();

  // 1. Face avant bombée (i : y croissant, j : z croissant => normale -x).
  const cols = 10;
  const frontRows = [];
  const frontUvs = [];
  for (const [y, half, fx] of LEVELS) {
    const row = [];
    const uvRow = [];
    for (let j = 0; j <= cols; j += 1) {
      const s = -1 + (2 * j) / cols;
      const z = half * s;
      row.push([frontX(fx, Math.abs(s)), y, z]);
      uvRow.push(uvEnd('nose', z, y));
    }
    frontRows.push(row);
    frontUvs.push(uvRow);
  }
  mesh.skin(frontRows, frontUvs);

  // 2. Face arrière (i : y croissant, j : z décroissant => normale +x).
  const rearCols = 8;
  const rearRows = [];
  const rearUvs = [];
  for (const [y, half, , rx] of LEVELS) {
    const row = [];
    const uvRow = [];
    for (let j = 0; j <= rearCols; j += 1) {
      const s = 1 - (2 * j) / rearCols;
      const z = half * s;
      row.push([rearX(rx, Math.abs(s)), y, z]);
      uvRow.push(uvEnd('tail', -z, y));
    }
    rearRows.push(row);
    rearUvs.push(uvRow);
  }
  mesh.skin(rearRows, rearUvs);

  // 3. Flancs hauts et arêtes de toit arrondies, au-dessus de la ligne des passages de roues.
  const upperLevels = LEVELS.slice(2); // de ARCH_Y à ROOF_Y
  const xs = [0, 0.04, 0.16, 0.38, 0.64, 0.86, 0.96, 1];
  for (const side of [-1, 1]) {
    const key = side < 0 ? 'right' : 'left';
    const order = side > 0 ? xs : xs.toReversed();
    const rows = [];
    const uvs = [];
    for (const [y, half, fx, rx] of upperLevels) {
      const xStart = frontX(fx, 1);
      const xEnd = rearX(rx, 1);
      // Étire la frange haute [roof..ROOF_Y] jusqu'au haut de la texture (BUS.height) pour garder le pavillon noir.
      const texY = y > BUS.roof ? BUS.roof + ((y - BUS.roof) / (ROOF_Y - BUS.roof)) * (BUS.height - BUS.roof) : y;
      const row = [];
      const uvRow = [];
      for (const t of order) {
        const x = xStart + (xEnd - xStart) * t;
        row.push([x, y, half * side]);
        uvRow.push(uvSide(key, sideTexX(x, xStart, xEnd), texY));
      }
      rows.push(row);
      uvs.push(uvRow);
    }
    mesh.skin(rows, uvs);
    addLowerFlank(mesh, side);
  }

  // 4. Pavillon / toit bombé (i : x croissant, j : z croissant => normale +y).
  const [, roofHalf, roofFx, roofRx] = LEVELS.at(-1);
  const roofCols = 6;
  const roofRows = [];
  const roofUvs = [];
  for (const t of [0, 0.15, 0.5, 0.85, 1]) {
    const row = [];
    const uvRow = [];
    for (let j = 0; j <= roofCols; j += 1) {
      const s = -1 + (2 * j) / roofCols;
      const z = roofHalf * s;
      const x0 = frontX(roofFx, Math.abs(s));
      const x1 = rearX(roofRx, Math.abs(s));
      const x = x0 + (x1 - x0) * t;
      const crown = CROWN * (1 - s * s) * Math.sin(Math.PI * (0.1 + 0.8 * t));
      row.push([x, ROOF_Y + crown, z]);
      uvRow.push(uvTop(x, -z));
    }
    roofRows.push(row);
    roofUvs.push(uvRow);
  }
  mesh.skin(roofRows, roofUvs);

  // 5. Équipements : coffre de batteries, rétroviseurs caméra, soubassement et roues de 0,96 m.
  addRoofPack(mesh);
  addCameraMirrors(mesh);
  mesh.beam([0.5, BUS.floor + 0.04, 0], [BUS.length - 0.5, BUS.floor + 0.04, 0], BUS.width - 0.85, 0.12, 'under');
  for (const axle of BUS.axles) {
    for (const side of [-1, 1]) addWheel(mesh, axle, side);
  }

  return mesh.build();
}

let sharedGeometry;

/** Géométrie partagée entre tous les bus. */
export function busGeometry() {
  sharedGeometry ??= buildBusGeometry();
  return sharedGeometry;
}

// ---------- Textures partagées ----------

function makeSheet(scale, background, draw) {
  const canvas = Object.assign(document.createElement('canvas'), {
    width: Math.ceil(ATLAS_W * scale),
    height: Math.ceil(ATLAS_H * scale),
  });
  const pen = canvas.getContext('2d');
  pen.fillStyle = background;
  pen.fillRect(0, 0, canvas.width, canvas.height);

  const inRegion = (region, originX, originY, paint) => {
    pen.save();
    pen.beginPath();
    pen.rect((region.left - 0.04) * scale, (region.top - 0.04) * scale, (region.w + 0.08) * scale, (region.h + 0.08) * scale);
    pen.clip();
    pen.setTransform(scale, 0, 0, -scale, (region.left - originX) * scale, (region.top + region.h + originY) * scale);
    paint(pen);
    pen.restore();
  };

  draw(pen, inRegion);
  const texture = new THREE.CanvasTexture(canvas);
  texture.anisotropy = 8;
  return texture;
}

function paintSwatches(pen, scale, palette) {
  swatchNames.forEach((name, i) => {
    const [col, row] = [i % 4, Math.floor(i / 4)];
    pen.fillStyle = palette[name];
    pen.fillRect((SWATCH_ORIGIN[0] + col * SWATCH_STEP) * scale, (SWATCH_ORIGIN[1] + row * SWATCH_STEP) * scale, 0.5 * scale, 0.5 * scale);
  });
}

let cachedTextures;

/** Textures jour, nuit et brillance du bus. `small` : définition réduite sur téléphone. */
export function busTextures(small) {
  if (cachedTextures) return cachedTextures;
  const scale = small ? 34 : 66;
  const map = makeSheet(scale, '#121519', (pen, inRegion) => {
    inRegion(REGIONS.right, 0, 0, (day) => paintSide('right', { mirrored: true, day }));
    inRegion(REGIONS.left, 0, 0, (day) => paintSide('left', { day }));
    inRegion(REGIONS.top, 0, -HALF, (day) => paintTop({ day }));
    inRegion(REGIONS.nose, -HALF, 0, (day) => paintNose({ day }));
    inRegion(REGIONS.tail, -HALF, 0, (day) => paintTail({ day }));
    paintSwatches(pen, scale, SWATCHES);
  });
  const emissiveMap = makeSheet(scale / 2, '#000', (_, inRegion) => {
    inRegion(REGIONS.right, 0, 0, (night) => paintSide('right', { mirrored: true, night }));
    inRegion(REGIONS.left, 0, 0, (night) => paintSide('left', { night }));
    inRegion(REGIONS.top, 0, -HALF, (night) => paintTop({ night }));
    inRegion(REGIONS.nose, -HALF, 0, (night) => paintNose({ night }));
    inRegion(REGIONS.tail, -HALF, 0, (night) => paintTail({ night }));
  });
  const specularMap = makeSheet(scale / 2, '#000', (pen, inRegion) => {
    const base = (shine, x, y, w, h) => { shine.fillStyle = '#2a2a2a'; shine.fillRect(x, y, w, h); };
    inRegion(REGIONS.right, 0, 0, (shine) => { base(shine, 0, 0, BUS.length, BUS.height); paintSide('right', { mirrored: true, shine }); });
    inRegion(REGIONS.left, 0, 0, (shine) => { base(shine, 0, 0, BUS.length, BUS.height); paintSide('left', { shine }); });
    inRegion(REGIONS.top, 0, -HALF, (shine) => { base(shine, 0, -HALF, BUS.length, BUS.width); paintTop({ shine }); });
    inRegion(REGIONS.nose, -HALF, 0, (shine) => { base(shine, -HALF, 0, BUS.width, BUS.height); paintNose({ shine }); });
    inRegion(REGIONS.tail, -HALF, 0, (shine) => { base(shine, -HALF, 0, BUS.width, BUS.height); paintTail({ shine }); });
    paintSwatches(pen, scale / 2, SWATCH_SHINE);
  });
  map.colorSpace = THREE.SRGBColorSpace;
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  cachedTextures = { map, emissiveMap, specularMap };
  return cachedTextures;
}

// ---------- Girouette ----------

const signs = new Map();

/** Numéro de ligne à diodes blanches, en haut du pare-brise bombé. */
export function busSign(name) {
  if (!signs.has(name)) {
    const canvas = Object.assign(document.createElement('canvas'), { width: 256, height: 64 });
    const pen = canvas.getContext('2d');
    pen.fillStyle = '#090b0e';
    pen.fillRect(0, 0, 256, 64);
    pen.fillStyle = '#f5f8ff';
    pen.font = '700 52px Archivo, sans-serif';
    pen.textAlign = 'center';
    pen.textBaseline = 'middle';
    pen.fillText(name, 128, 34);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    signs.set(name, new THREE.MeshBasicMaterial({ map: texture, fog: false }));
  }
  // Bandeau légèrement galbé recouvrant la boîte noire de girouette en haut du pare-brise.
  const [yLow, yHigh, halfW, segs] = [2.69, 3.00, 0.94, 6];
  const [, , fxLow] = interpLevel(yLow);
  const [, , fxHigh] = interpLevel(yHigh);
  const pos = [];
  const uv = [];
  const idx = [];
  for (let i = 0; i <= segs; i += 1) {
    const t = i / segs;
    const z = -halfW + 2 * halfW * t;
    const s = Math.abs(z) / HALF;
    pos.push(frontX(fxLow, s) - 0.018, yLow, z, frontX(fxHigh, s) - 0.018, yHigh, z);
    uv.push(t, 0, t, 1);
    if (i < segs) {
      const k = i * 2;
      idx.push(k, k + 2, k + 3, k, k + 3, k + 1);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(idx);
  geometry.computeVertexNormals();
  return new THREE.Mesh(geometry, signs.get(name));
}
