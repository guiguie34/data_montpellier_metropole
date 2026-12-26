// Arbres : bouquets de feuilles découpés, selon le port de chaque arbre et la saison.
import * as THREE from '../vendor/three/three.module.min.js';
import { breathe } from './air.js';

const DECIDUOUS = 0;
const PINE = 2;
const CYPRESS = 3;
const PALM = 4;
const TILE = 512;

/** Tirages reproductibles : la même ville à chaque visite. */
function dice(seed) {
  let state = seed;
  return () => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
}

/** Image à deux moitiés : feuillage à gauche, rameaux nus à droite. */
function clumps(kind) {
  const canvas = Object.assign(document.createElement('canvas'), { width: TILE * 2, height: TILE });
  const pen = canvas.getContext('2d');
  const random = dice(kind * 77 + 5);
  const leaf = (x, y, length, width, turn, light) => {
    pen.save();
    pen.translate(x, y);
    pen.rotate(turn);
    pen.fillStyle = `rgb(${light},${light},${light})`;
    pen.beginPath();
    pen.ellipse(0, 0, length, width, 0, 0, 7);
    pen.fill();
    pen.restore();
  };
  const needles = kind === PINE || kind === CYPRESS;
  const count = needles ? 2300 : 1900;
  for (let i = 0; i < count; i += 1) {
    const turn = random() * 6.283;
    const far = Math.sqrt(random()) * TILE * 0.44;
    const light = 105 + (150 * i) / count - random() * 60; // les dernières posées sont les plus claires
    const [x, y] = [TILE / 2 + Math.cos(turn) * far, TILE / 2 + Math.sin(turn) * far];
    if (needles) leaf(x, y, 17, 2.4, turn + random() - 0.5, light);
    else leaf(x, y, 7 + random() * 5, 4 + random() * 3, random() * 6.283, light);
  }
  const branch = (x, y, length, turn, width) => {
    if (length < 15) return;
    const [ex, ey] = [x + Math.cos(turn) * length, y + Math.sin(turn) * length];
    pen.strokeStyle = `rgb(${150 + random() * 70},${150},${150})`;
    pen.lineWidth = width;
    pen.beginPath();
    pen.moveTo(x, y);
    pen.lineTo(ex, ey);
    pen.stroke();
    for (let i = 0; i < 3; i += 1) branch(ex, ey, length * (0.55 + random() * 0.25), turn + (random() - 0.5) * 1.9, width * 0.66);
  };
  pen.beginPath();
  pen.rect(TILE, 0, TILE, TILE);
  pen.clip();
  for (let i = 0; i < 7; i += 1) branch(TILE * 1.5, TILE * 0.5, TILE * 0.17, i * 0.9 + random(), 9);
  // Fond de la teinte moyenne, transparent : évite un liseré noir autour des feuilles.
  const image = pen.getImageData(0, 0, canvas.width, canvas.height);
  for (let i = 0; i < image.data.length; i += 4) {
    if (image.data[i + 3] < 128) image.data.set([150, 150, 150, 0], i);
    else image.data[i + 3] = 255;
  }
  const texture = new THREE.DataTexture(image.data, canvas.width, canvas.height);
  Object.assign(texture, {
    magFilter: THREE.LinearFilter, minFilter: THREE.LinearMipmapLinearFilter,
    generateMipmaps: true, colorSpace: THREE.SRGBColorSpace, needsUpdate: true,
  });
  return texture;
}

class Builder {
  constructor() {
    this.position = [];
    this.normal = [];
    this.uv = [];
    this.shade = [];
  }

  /** Panneau centré sur `at`, porté par deux axes, éclairé comme la surface de la couronne. */
  card(at, right, up, normal, shade) {
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]];
    for (const [a, b] of corners) {
      const p = at.clone().addScaledVector(right, a).addScaledVector(up, b);
      this.position.push(p.x, p.y, p.z);
      const n = normal.clone().addScaledVector(p.clone().normalize(), 0.5).normalize();
      this.normal.push(n.x, n.y, n.z);
      this.uv.push(((a + 1) / 2) * 0.48 + 0.01, (b + 1) / 2);
      this.shade.push(shade);
    }
  }

  build() {
    const geometry = new THREE.BufferGeometry();
    for (const [name, size] of [['position', 3], ['normal', 3], ['uv', 2], ['shade', 1]]) {
      geometry.setAttribute(name, new THREE.Float32BufferAttribute(this[name], size));
    }
    return geometry;
  }
}

/** Couronne de rayon 1, centrée en 0, faite de `count` bouquets. */
function crown(kind, count) {
  const random = dice(kind * 131 + count);
  const builder = new Builder();
  if (kind === PALM) {
    for (let i = 0; i < count; i += 1) {
      const turn = i * 2.4;
      const lift = 0.75 - (1.5 * i) / count;
      const out = new THREE.Vector3(Math.cos(turn), lift, Math.sin(turn)).normalize();
      const right = new THREE.Vector3(-Math.sin(turn), 0, Math.cos(turn)).multiplyScalar(0.42);
      builder.card(out.clone().multiplyScalar(0.55), right, out.clone().multiplyScalar(0.55), out, 0.75 + 0.25 * lift);
    }
    return builder.build();
  }
  const size = 1.55 / Math.sqrt(count / 7);
  for (let i = 0; i < count; i += 1) {
    // Points régulièrement répartis sur la boule, à des profondeurs variées.
    const y = 1 - (2 * (i + 0.5)) / count;
    const ring = Math.sqrt(1 - y * y);
    const out = new THREE.Vector3(Math.cos(i * 2.39996) * ring, y, Math.sin(i * 2.39996) * ring);
    const depth = 0.55 + 0.33 * random();
    const at = out.clone().multiplyScalar(depth);
    const face = out.clone().add(new THREE.Vector3(random() - 0.5, random() - 0.2, random() - 0.5).multiplyScalar(1.3)).normalize();
    const right = new THREE.Vector3(random() - 0.5, random() - 0.5, random() - 0.5).cross(face).normalize();
    const up = face.clone().cross(right);
    const scale = size * (0.8 + 0.4 * random());
    // Le bas et l'intérieur de la couronne reçoivent moins de ciel.
    const shade = 0.55 + 0.25 * (y * 0.5 + 0.5) + 0.35 * (depth - 0.55) / 0.33;
    builder.card(at, right.multiplyScalar(scale), up.multiplyScalar(scale), out, Math.min(shade, 1.1));
  }
  return builder.build();
}

const season = { bare: { value: 0 }, autumn: { value: 0 } };

/** Part d'arbres caducs sans feuilles, et teinte d'automne, selon le jour de l'année. */
export function setSeason(day) {
  const ramp = (a, b) => THREE.MathUtils.smoothstep(day, a, b);
  season.bare.value = Math.max(ramp(318, 350), 1 - ramp(74, 108));
  season.autumn.value = ramp(278, 325) * (day < 366 ? 1 : 0) + (day < 60 ? 1 : 0);
}

const LEAF_VERTEX = /* glsl */ `
attribute float shade;
uniform float bare;
uniform float autumn;
varying float vShade;
varying float vBare;
varying float vRust;
varying vec3 vLeaf;
`;

const LEAF_PLACE = /* glsl */ `
#include <uv_vertex>
{
  float luck = fract(sin(dot(instanceMatrix[3].xz, vec2(12.9898, 78.233))) * 43758.5453);
  vBare = SHEDS * step(luck, bare - 0.001);
  vRust = SHEDS * clamp(autumn * 1.6 - luck * 0.6, 0.0, 1.0);
  vShade = shade;
  vMapUv.x += vBare * 0.5;
  vLeaf = vec3(instanceMatrix * vec4(position, 1.0));
  vLeaf.y = (position.y + 1.0) * length(instanceMatrix[1].xyz);
}
`;

// De loin, l'image réduite efface les fins détails : on renforce l'opacité pour garder la densité.
const COVER = /* glsl */ `
{
  vec2 texel = vMapUv * vec2(${2 * TILE}.0, ${TILE}.0);
  float level = max(0.0, 0.5 * log2(max(dot(dFdx(texel), dFdx(texel)), dot(dFdy(texel), dFdy(texel)))));
  diffuseColor.a *= 1.0 + level * mix(0.22, 0.42, vBare);
}
#include <alphatest_fragment>
`;

// Un bouquet vu par la tranche formerait une lame : il s'efface.
const EDGE = /* glsl */ `
{
  vec3 flat_ = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition)));
  diffuseColor.a *= smoothstep(0.12, 0.42, abs(dot(flat_, normalize(vViewPosition))));
}
`;

const once = (make) => {
  const made = new Map();
  return (...key) => {
    const name = key.join();
    if (!made.has(name)) made.set(name, make(...key));
    return made.get(name);
  };
};
const leafImage = once(clumps);
const crownShape = once(crown);
const trunkShape = once(() => new THREE.CylinderGeometry(0.55, 1, 1, 6, 1, true).translate(0, 0.5, 0));
const barkMaterial = once(() => breathe(new THREE.MeshLambertMaterial({ color: '#8a7f70' }), 'bark'));

function leafMaterials(kind, shared) {
  const map = leafImage(kind);
  const sheds = kind === DECIDUOUS ? '1.0' : '0.0';
  const place = (shader) => {
    Object.assign(shader.uniforms, season);
    shader.vertexShader = LEAF_VERTEX + shader.vertexShader.replace('#include <uv_vertex>', LEAF_PLACE.replaceAll('SHEDS', sheds));
  };
  const look = { map, alphaTest: 0.42, side: THREE.DoubleSide };
  const material = breathe(new THREE.MeshLambertMaterial(look), `leaf${sheds}`, (shader) => {
    place(shader);
    Object.assign(shader.uniforms, { lampLight: shared.lampLight, citySize: shared.citySize, cityCentre: shared.cityCentre, night: shared.night });
    shader.fragmentShader = `varying float vShade; varying float vBare; varying float vRust; varying vec3 vLeaf;
      uniform sampler2D lampLight; uniform vec2 citySize; uniform vec2 cityCentre; uniform float night;\n${shader.fragmentShader}`
      // Les deux faces d'un bouquet sont éclairées comme la couronne, pas comme un panneau.
      .replace('#include <normal_fragment_begin>', 'vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;')
      .replace('#include <color_fragment>', /* glsl */ `
        #include <color_fragment>
        float leafLight = dot(diffuseColor.rgb, vec3(0.333));
        diffuseColor.rgb = mix(diffuseColor.rgb, leafLight * vec3(1.9, 1.05, 0.34), vRust * 0.85);
        diffuseColor.rgb = mix(diffuseColor.rgb * vShade, vec3(0.30, 0.26, 0.22) * vShade, vBare);
      `)
      .replace('#include <alphatest_fragment>', EDGE + COVER)
      // Les lampadaires éclairent les couronnes par en dessous.
      .replace('#include <emissivemap_fragment>', /* glsl */ `
        float lamps = texture2D(lampLight, (vec2(vLeaf.x, -vLeaf.z) - cityCentre) / citySize + 0.5).r;
        totalEmissiveRadiance += diffuseColor.rgb * lamps * night * exp(-vLeaf.y / 5.0) * vec3(1.5, 0.95, 0.45);
      `);
  });
  const shadow = new THREE.MeshDepthMaterial({ ...look, depthPacking: THREE.RGBADepthPacking });
  shadow.customProgramCacheKey = () => `leafShadow${sheds}`;
  shadow.onBeforeCompile = (shader) => {
    place(shader);
    shader.fragmentShader = `varying float vBare;\n${shader.fragmentShader.replace('#include <alphatest_fragment>', COVER)}`;
  };
  return { material, shadow };
}

const up = new THREE.Vector3(0, 1, 0);

/** Proportions selon le port : [largeur, épaisseur de la couronne, tronc], en mètres. */
function habit(kind, height, radius) {
  if (kind === PALM) return [2.1, 1.9, 0.2];
  if (kind === CYPRESS) return [Math.min(radius, height * 0.17), height * 0.48, 0.12];
  if (kind === PINE) return [Math.min(radius, height * 0.55), height * 0.24, 0.1 + height * 0.02];
  const wide = Math.min(radius, height * 0.6);
  return [wide, Math.min(height * 0.42, wide * 1.45), 0.08 + height * 0.02];
}

const ROAD = 1.8; // m ; demi-largeur d'un bus, rétroviseurs et tronc compris

/** Ce point est-il sur le passage d'un bus ? `roads` : tracés en [x, z]. */
export function onRoad(roads, x, z) {
  return roads.some((road) => road.some(([bx, bz], i) => {
    if (!i) return false;
    const [ax, az] = road[i - 1];
    const [dx, dz] = [bx - ax, bz - az];
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
    return Math.hypot(x - ax - t * dx, z - az - t * dz) < ROAD;
  }));
}

export class Forest {
  constructor(small, shared) {
    this.kinds = [0, 1, 2, 3, 4].map((kind) => {
      const counts = kind === PALM ? [30, 16, 9] : small ? [30, 16, 8] : [130, 30, 10];
      return { shapes: counts.map((count) => crownShape(kind, count)), ...leafMaterials(kind, shared) };
    });
    this.trunk = trunkShape();
    this.bark = barkMaterial();
  }

  /** Plante les arbres d'une tuile. Renvoie les couronnes, groupées par port, et les troncs. */
  plant(data, count, west, south) {
    const spots = [];
    const groups = new Map();
    const trunks = new THREE.InstancedMesh(this.trunk, this.bark, count);
    const matrix = new THREE.Matrix4();
    const turn = new THREE.Quaternion();
    const color = new THREE.Color();
    for (let i = 0; i < count; i += 1) {
      const kind = data[i * 7 + 6];
      groups.set(kind, (groups.get(kind) ?? 0) + 1);
    }
    const crowns = new Map([...groups].map(([kind, size]) => {
      const { shapes, material, shadow } = this.kinds[kind];
      const mesh = new THREE.InstancedMesh(shapes[1], material, size);
      mesh.customDepthMaterial = shadow;
      mesh.userData.kind = kind;
      return [kind, { mesh, next: 0 }];
    }));
    for (let i = 0; i < count; i += 1) {
      const [x, foot, y, tall, spread, paint, kind] = data.subarray(i * 7, i * 7 + 7);
      const height = tall / 100;
      const [wide, thick, girth] = habit(kind, height, spread / 100);
      const place = new THREE.Vector3(west + x / 100, foot / 100, south - y / 100);
      turn.setFromAxisAngle(up, i * 2.4);
      trunks.setMatrixAt(i, matrix.compose(place, turn, new THREE.Vector3(girth, Math.max(height - thick, 0.3), girth)));
      place.y += height - thick;
      const { mesh, next } = crowns.get(kind);
      mesh.setMatrixAt(next, matrix.compose(place, turn, new THREE.Vector3(wide, thick, wide)));
      mesh.setColorAt(next, this.tint(color, paint, kind));
      crowns.get(kind).next = next + 1;
      spots.push({ x: place.x, z: place.z, crown: mesh, index: next });
    }
    trunks.userData.spots = spots;
    return { crowns: [...crowns.values()].map((c) => c.mesh), trunks };
  }

  /** Retire les arbres plantés sur la chaussée d'un bus ; rend leur nombre. */
  clear(trunks, roads) {
    let cleared = 0;
    trunks.userData.spots.forEach(({ x, z, crown, index }, i) => {
      if (!onRoad(roads, x, z)) return;
      const gone = new THREE.Matrix4().makeScale(0, 0, 0).setPosition(x, 0, z);
      trunks.setMatrixAt(i, gone);
      crown.setMatrixAt(index, gone);
      trunks.instanceMatrix.needsUpdate = true;
      crown.instanceMatrix.needsUpdate = true;
      cleared += 1;
    });
    return cleared;
  }

  /** Couleur prise sur la photo, ramenée à la clarté d'un feuillage au soleil. */
  tint(color, paint, kind) {
    color.setRGB((paint >> 11) / 31, ((paint >> 5) & 63) / 63, (paint & 31) / 31, THREE.SRGBColorSpace);
    const light = 0.299 * color.r + 0.587 * color.g + 0.114 * color.b;
    color.multiplyScalar(Math.min(4, 0.36 / Math.max(light, 0.02)));
    const target = kind === PINE ? [0.27, 0.36, 0.13] : kind === CYPRESS ? [0.17, 0.25, 0.10]
      : kind === PALM ? [0.36, 0.44, 0.16] : kind === DECIDUOUS ? [0.33, 0.44, 0.13] : [0.26, 0.34, 0.15];
    return color.lerp(new THREE.Color(...target), 0.72);
  }

  /** Les formes et les images sont partagées entre quartiers : seules les matières sont à libérer. */
  dispose() {
    for (const { material, shadow } of this.kinds) {
      material.dispose();
      shadow.dispose();
    }
  }

  /** Finesse des couronnes selon la distance au regard. */
  detail(crowns, far) {
    for (const mesh of crowns) mesh.geometry = this.kinds[mesh.userData.kind].shapes[far < 50 ? 0 : far < 330 ? 1 : 2];
  }
}

