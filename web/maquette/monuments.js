// Monuments modélisés à la main, à la place du volume simple tiré des données de la Métropole.
// tools/build_model.py lit aussi monuments.json, pour ne pas construire ce volume.
import * as THREE from '../vendor/three/three.module.min.js';
import { breathe } from './air.js';

const MAKERS = {
  'stade-mosson': () => import('./stade.js'),
  'arc-triomphe': () => import('./arc.js'),
  'chateau-eau': () => import('./chateau.js'),
  aqueduc: () => import('./aqueduc.js'),
  'arbre-blanc': () => import('./arbre.js'),
  'antigone-ouest': () => import('./antigone-ouest.js'),
  'antigone-est': () => import('./antigone-est.js'),
  'hotel-de-ville': () => import('./mairie.js'),
  corum: () => import('./corum.js'),
  'gare-saint-roch': () => import('./gare-saint-roch.js'),
  'gare-sud-de-france': () => import('./gare-sud.js'),
  cathedrale: () => import('./cathedrale.js'),
  'louis-xiv': () => import('./louis.js'),
  opera: () => import('./opera.js'),
  'trois-graces': () => import('./graces.js'),
  pierresvives: () => import('./pierresvives.js'),
  nuage: () => import('./nuage.js'),
  rbc: () => import('./rbc.js'),
  belaroia: () => import('./belaroia.js'),
  'sainte-anne': () => import('./sainte-anne.js'),
  'eglise-saint-roch': () => import('./eglise-saint-roch.js'),
  polygone: () => import('./polygone.js'),
  thessalie: () => import('./thessalie.js'),
  odysseum: () => import('./odysseum.js'),
  'cour-appel': () => import('./cour-appel.js'),
  prefecture: () => import('./prefecture.js'),
  'pm-recents': () => import('./pm-recents.js'),
  'pm-bassin': () => import('./pm-bassin.js'),
  'pm-parc': () => import('./pm-parc.js'),
  'terminus-mosson': () => import('./terminus-mosson.js'),
  'occitanie': () => import('./occitanie.js'),
  'anima': () => import('./anima.js'),
  'cambaceres': () => import('./cambaceres.js'),
  'murviel': () => import('./murviel.js'),
  'cournonterral': () => import('./cournonterral.js'),
  'laverune': () => import('./laverune.js'),
  'philippides': () => import('./philippides.js'),
  'lapeyronie': () => import('./lapeyronie.js'),
  'atrium': () => import('./atrium.js'),
  'grammont': () => import('./grammont.js'),
  'zenith': () => import('./zenith.js'),
  'triangle': () => import('./triangle.js'),
  'saint-charles': () => import('./saint-charles.js'),
  'temple': () => import('./temple.js'),
  'saint-mathieu': () => import('./saint-mathieu.js'),
  'saint-denis': () => import('./saint-denis.js'),
  'panacee': () => import('./panacee.js'),
  'fac-droit': () => import('./fac-droit.js'),
  'agora': () => import('./agora.js'),
  'varennes': () => import('./varennes.js'),
  'tresoriers': () => import('./tresoriers.js'),
  'saint-come': () => import('./saint-come.js'),
  'higher-roch': () => import('./higher-roch.js'),
  'parc-expo': () => import('./parc-expo.js'),
  'faculte-medecine': () => import('./faculte-medecine.js'),
  'koh-i-noor': () => import('./koh-i-noor.js'),
  'folie-divine': () => import('./folie-divine.js'),
  'lycee-freche': () => import('./lycee-freche.js'),
  'tropisme': () => import('./tropisme.js'),
  'serre-amazonienne': () => import('./serre-amazonienne.js'),
  'bougnol': () => import('./bougnol.js'),
  'stade-manoir': () => import('./stade-manoir.js'),
  'aqueduc-castries': () => import('./aqueduc-castries.js'),
  'castries': () => import('./castries.js'),
  'meric': () => import('./meric.js'),
  'mogere': () => import('./mogere.js'),
  'chateau-o': () => import('./chateau-o.js'),
  'flaugergues': () => import('./flaugergues.js'),
  'mediatheque': () => import('./mediatheque.js'),
  'piscine': () => import('./piscine.js'),
  'esplanade': () => import('./esplanade.js'),
  'notre-dame-tables': () => import('./notre-dame-tables.js'),
  'moco': () => import('./moco.js'),
  'canourgue': () => import('./canourgue.js'),
  maguelone: () => import('./maguelone.js'),
  arena: () => import('./arena.js'),
  babotte: () => import('./babotte.js'),
  'musee-fabre': () => import('./musee-fabre.js'),
  citadelle: () => import('./citadelle.js'),
  scaphandrier: () => import('./scaphandrier.js'),
  'halles-castellane': () => import('./halles-castellane.js'),
  'halles-laissac': () => import('./halles-laissac.js'),
  'tour-des-pins': () => import('./tour-des-pins.js'),
  'jardin-plantes': () => import('./jardin-plantes.js'),
  'jardins-secrets': () => import('./jardins-secrets.js'),
  'esma': () => import('./esma.js'),
  'cite-creative': () => import('./cite-creative.js'),
};
/** Part de la nuit, de 0 à 1 ; réglée par maquette.js. */
export const night = { value: 0 };
const catalogue = fetch(new URL('monuments.json', import.meta.url)).then((r) => (r.ok ? r.json() : []), () => []);

/** Noms et points de vue, pour la recherche. */
export const monuments = () => catalogue;

/** Volume fait de facettes unies ; un motif répété dessine sièges et bardages sans facette de plus. */
export class Facets {
  /** `stone` : assises de pierre de taille ; `glow` : force des projecteurs la nuit, de 0 à 1. */
  constructor({ stone = false, glow = 0 } = {}) {
    Object.assign(this, { stone, glow });
    this.points = [];
    this.colors = [];
    this.uvs = [];
  }

  /** Quadrilatère ; `pattern` : [motif, période en mètres], répété de a vers b. */
  quad(a, b, c, d, color, pattern) {
    const [r, g, bl] = new THREE.Color(color).toArray();
    const v = pattern ? PATTERNS[pattern[0]] : PATTERNS.plain;
    const along = pattern ? Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / pattern[1] : 0;
    const [ua, ub] = pattern ? [0, along] : [0.5, 0.5];
    for (const [p, u] of [[a, ua], [b, ub], [c, ub], [a, ua], [c, ub], [d, ua]]) {
      this.points.push(...p);
      this.colors.push(r, g, bl);
      this.uvs.push(u, v);
    }
  }

  /** Poutre droite de section rectangulaire. */
  beam(from, to, wide, tall, color) {
    const [a, b] = [new THREE.Vector3(...from), new THREE.Vector3(...to)];
    const way = b.clone().sub(a).normalize();
    const side = new THREE.Vector3(0, 1, 0).cross(way);
    if (side.lengthSq() < 1e-4) side.set(1, 0, 0);
    side.normalize();
    const up = way.clone().cross(side).multiplyScalar(tall / 2);
    side.multiplyScalar(wide / 2);
    const ends = [a, b].map((p) => [[1, 1], [-1, 1], [-1, -1], [1, -1]]
      .map(([s, u]) => p.clone().addScaledVector(side, s).addScaledVector(up, u).toArray()));
    for (let i = 0; i < 4; i += 1) this.quad(ends[0][i], ends[0][(i + 1) % 4], ends[1][(i + 1) % 4], ends[1][i], color);
    this.quad(...ends[0], color);
    this.quad(...ends[1], color);
  }

  /** Range les faces de la plus grande à la plus petite, pour ne pas dessiner de loin les détails. */
  sort() {
    const { points } = this;
    const [a, b, c, n] = Array.from({ length: 4 }, () => new THREE.Vector3());
    const area = (i) => {
      a.fromArray(points, i);
      b.fromArray(points, i + 3).sub(a);
      c.fromArray(points, i + 6).sub(a);
      return n.crossVectors(b, c).length() / 2;
    };
    const areas = new Float32Array(points.length / 18);
    for (let i = 0; i < areas.length; i += 1) areas[i] = area(i * 18) + area(i * 18 + 9);
    const order = [...areas.keys()].sort((i, j) => areas[j] - areas[i]);
    const arrange = (list, size) => {
      const sorted = new Float32Array(list.length);
      order.forEach((from, to) => { for (let k = 0; k < size; k += 1) sorted[to * size + k] = list[from * size + k]; });
      return sorted;
    };
    this.points = arrange(points, 18);
    this.colors = arrange(this.colors, 18);
    this.uvs = arrange(this.uvs, 12);
    return areas.map((_, i) => areas[order[i]]);
  }

  mesh() {
    const areas = this.sort();
    const shape = new THREE.BufferGeometry();
    shape.userData.areas = areas;
    shape.setAttribute('position', new THREE.Float32BufferAttribute(this.points, 3));
    shape.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    shape.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    shape.computeVertexNormals();
    const map = patterns();
    const material = breathe(new THREE.MeshLambertMaterial({ map, vertexColors: true, side: THREE.DoubleSide }), `monument-${this.stone}-${this.glow}`, (shader) => finish(shader, this));
    material.userData.maps = [map];
    const mesh = new THREE.Mesh(shape, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  }
}

/** Joints de pierre calculés au pixel, et lumière chaude des projecteurs. */
function finish(shader, { stone, glow }) {
  Object.assign(shader.uniforms, { night });
  shader.vertexShader = `varying vec3 vSpot; varying vec3 vFace;\n${shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvSpot = position; vFace = normal;')}`;
  shader.fragmentShader = `varying vec3 vSpot; varying vec3 vFace; uniform float night;
    // Projecteurs au sol : murs éclairés, inégalement selon leur orientation ; toits presque noirs.
    float floodlit(vec3 face) { return mix(0.7 + 0.45 * abs(face.x), 0.22, face.y * face.y); }
    float grain(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    ${shader.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
      ${stone ? `{
        vec3 face = abs(normalize(vFace));
        bool flatTop = face.y > 0.7;
        float along = flatTop ? vSpot.x : (face.x > face.z ? vSpot.z : vSpot.x);
        vec2 place = vec2(along / 0.95, (flatTop ? vSpot.z : vSpot.y) / 0.46);
        float row = floor(place.y);
        place.x += 0.5 * mod(row, 2.0) + 0.13 * grain(vec2(row, 3.0));
        vec2 inside = abs(fract(place) - 0.5);
        vec2 soft = fwidth(place) + 0.02;
        float joint = max(smoothstep(0.5 - soft.x, 0.5, inside.x), smoothstep(0.5 - soft.y, 0.5, inside.y));
        float near = 1.0 - smoothstep(0.15, 0.6, max(soft.x, soft.y));
        diffuseColor.rgb *= 1.0 + near * (0.16 * (grain(vec2(floor(place.x), row)) - 0.5) - 0.22 * joint);
      }` : ''}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.7, 0.4) * night * ${glow.toFixed(3)}${glow < 0.6 ? ' * floodlit(normalize(vFace))' : ''};`)}`;
}

const PATTERNS = { plain: 1 / 6, seats: 0.5, ribs: 5 / 6 };

function patterns() {
  const pen = Object.assign(document.createElement('canvas'), { width: 32, height: 192 }).getContext('2d');
  pen.fillStyle = '#fff';
  pen.fillRect(0, 0, 32, 192);
  // Image retournée : le premier motif est en bas.
  pen.fillStyle = '#4c5057';
  pen.fillRect(0, 64, 3, 64);
  pen.fillRect(29, 64, 3, 64);
  pen.fillStyle = '#dadcde';
  pen.fillRect(0, 0, 11, 64);
  const texture = new THREE.CanvasTexture(pen.canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/** Panneau de texte, posé sur un mur ; `detail` : pixels par mètre. */
export function panel(lines, width, height, { ground, ink = '#fff', detail = 48 }) {
  const scale = Math.min(detail, 2048 / width);
  const pen = Object.assign(document.createElement('canvas'), { width: width * scale, height: height * scale }).getContext('2d');
  pen.fillStyle = ground;
  pen.fillRect(0, 0, width * scale, height * scale);
  pen.fillStyle = ink;
  pen.textAlign = 'center';
  pen.textBaseline = 'middle';
  const line = (height * scale) / lines.length;
  pen.font = `650 ${line * 0.72}px Archivo, sans-serif`;
  lines.forEach((text, i) => pen.fillText(text, (width * scale) / 2, line * (i + 0.54), width * scale * 0.94));
  const map = new THREE.CanvasTexture(pen.canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  const material = breathe(new THREE.MeshLambertMaterial({ map }), 'panneau');
  material.userData.maps = [map];
  return new THREE.Mesh(new THREE.PlaneGeometry(width, height), material);
}

/** Dessine d'un monument les faces plus grandes que `smallest` m². */
export function trim(meshes, smallest) {
  for (const { geometry } of meshes) {
    const { areas } = geometry.userData;
    let [low, high] = [0, areas.length];
    while (low < high) {
      const half = (low + high) >> 1;
      if (areas[half] >= smallest) low = half + 1; else high = half;
    }
    geometry.setDrawRange(0, low * 6);
  }
}

/** Monuments d'un quartier, posés à leur place. `locate` donne x et z d'un point en Lambert 93. */
export async function monumentsIn(contains, locate) {
  const found = [];
  for (const { id, place, turn } of await catalogue) {
    const [x, z] = locate(...place);
    if (!contains(x, z) || !MAKERS[id]) continue;
    const group = (await MAKERS[id]()).build();
    group.position.set(x, 0, z);
    group.rotation.y = THREE.MathUtils.degToRad(turn);
    found.push(group);
  }
  return found;
}
