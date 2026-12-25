// Matières de la ville : photo aérienne sur le sol et les toits, façades dessinées par le calcul.
// Réel : volumes, toits, hauteurs, emplacement des commerces, de l'eau et des lampadaires.
// Inventé : fenêtres, volets, balcons, enduits, devantures et fenêtres allumées,
// sauf place de la Comédie, où les façades viennent de photos de rue.
import { MeshLambertMaterial } from '../vendor/three/three.module.min.js';
import { breathe } from './air.js';

const VERTEX = /* glsl */ `
attribute float foot;
attribute vec4 wall;
attribute float code;
varying vec3 vSpot;
varying vec3 vFace;
varying vec4 vWall;
varying float vFoot;
flat varying float vCode;
`;

const FRAGMENT = /* glsl */ `
uniform sampler2D detail;
uniform sampler2D overview;
uniform sampler2D lampLight;
uniform sampler2D skyView;
uniform sampler2D places;
uniform float hasDetail;
uniform vec4 tileBox;
uniform vec2 citySize;
uniform vec2 cityCentre;
uniform float night;
uniform float awake;
uniform float open;
uniform float time;
uniform vec3 sunWay;
uniform vec3 sunTint;
uniform vec3 zenith;
uniform vec3 horizon;
varying vec3 vSpot;
varying vec3 vFace;
varying vec4 vWall;
varying float vFoot;
flat varying float vCode;

float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float grain(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
/** Bande de a à b, adoucie sur un pixel. */
float band(float x, float a, float b, float soft) {
  return smoothstep(a - soft, a + soft, x) - smoothstep(b - soft, b + soft, x);
}
/** Ciel vu dans une direction : ce que reflètent vitres et eau. */
vec3 skyToward(vec3 way) {
  vec3 color = mix(horizon, zenith, pow(clamp(way.y * 1.7, 0.0, 1.0), 0.6));
  float near = max(dot(way, sunWay), 0.0);
  color += sunTint * (pow(near, 14.0) * 0.18 + pow(near, 900.0) * 5.0);
  // Sous l'horizon, la vitre reflète la rue d'en face.
  return mix(color * vec3(0.34, 0.31, 0.28), color, smoothstep(-0.12, 0.1, way.y));
}

vec3 facade(vec3 look, float shop, out vec3 glow, out vec3 shine) {
  float code = vCode < 0.0 ? vCode + 256.0 : vCode;
  bool modern = code > 127.5;
  float seed = fract(mod(code, 128.0) * 0.61803);
  float tone = fract(seed * 7.31);
  float up = vSpot.y - vFoot;
  float x = vWall.x;
  float under = vWall.w - up; // distance au haut du mur
  float sharp = max(fwidth(up), fwidth(x));
  float soft = max(sharp * 0.6, 0.015);
  // De loin, les détails se fondent dans une teinte moyenne au lieu de scintiller.
  float clear = 1.0 - smoothstep(0.35, 1.1, sharp);
  float fine = 1.0 - smoothstep(0.04, 0.16, sharp);
  glow = vec3(0.0);
  shine = vec3(0.0);

  // Pierre de Castries, enduits clairs ou ocre ; bétons et enduits blancs pour les toits plats.
  bool stone = !modern && seed < 0.42;
  vec3 base = modern
    ? mix(vec3(0.80, 0.77, 0.71), vec3(0.60, 0.585, 0.55), tone * tone)
    : stone ? mix(vec3(0.74, 0.63, 0.45), vec3(0.80, 0.72, 0.56), tone)
    : seed < 0.86 ? mix(vec3(0.80, 0.68, 0.52), vec3(0.86, 0.80, 0.69), tone)
    : mix(vec3(0.80, 0.58, 0.43), vec3(0.80, 0.66, 0.44), tone);

  float coarse = grain(vec2(x * 0.45 + code, up * 0.35));
  float streak = grain(vec2(x * 2.3 + code, up * 0.16));
  base *= 0.90 + 0.13 * coarse + 0.06 * streak;
  base *= 1.0 + (grain(vec2(x, up) * 9.0) - 0.5) * 0.10 * fine;
  // Coulures sous la corniche et salissures au pied.
  base *= 1.0 - 0.16 * smoothstep(0.55, 1.0, streak) * smoothstep(3.5, 0.3, under);
  base *= mix(vec3(0.80, 0.78, 0.76), vec3(1.0), smoothstep(0.0, 1.6, up + coarse));
  if (stone && fine > 0.0) {
    float row = floor(up / 0.36);
    vec2 cell = vec2(fract((x + 0.4 * mod(row, 2.0)) / 0.82) * 0.82, fract(up / 0.36) * 0.36);
    float joint = max(1.0 - smoothstep(0.0, 0.012 + soft, cell.x), 1.0 - smoothstep(0.0, 0.012 + soft, cell.y));
    base *= 1.0 - 0.16 * joint * fine;
    base *= 1.0 + (hash(vec2(row, floor((x + 0.4 * mod(row, 2.0)) / 0.82)) + code) - 0.5) * 0.12 * fine;
  }

  float storey = modern ? 2.95 : 3.45;
  float bay = modern ? 3.1 + seed : 2.7 + 0.8 * seed;
  float bays = floor(vWall.y / bay);
  float level = floor(up / storey);
  float v = up - level * storey;
  bool street = level < 0.5;
  if (!modern) {
    // Bandeau à chaque étage et corniche sous le toit, avec leur ombre.
    float bandeau = band(v, 0.0, 0.13, soft) * step(0.5, level) * step(vWall.z + 0.5, up);
    base *= 1.0 + 0.13 * bandeau - 0.22 * band(v, storey - 0.13, storey, soft) * clear;
    if (vWall.w - vWall.z > 5.0) {
      base *= 1.0 + 0.12 * band(under, 0.0, 0.42, soft) - 0.30 * band(under, 0.42, 0.72, soft) * clear;
    }
  }

  bool holds = bays >= 1.0 && level * storey + 0.5 > vWall.z && (level + 1.0) * storey - 0.3 < vWall.w;
  if (!holds) return base;

  float width = vWall.y / bays;
  float column = floor(x / width);
  float u = (fract(x / width) - 0.5) * width;
  vec2 cell = vec2(column + floor(vWall.y * 3.0), level * 7.0 + code);
  float dice = hash(cell);
  float other = fract(dice * 57.0);
  bool front = street && shop > 0.35; // vitrine
  bool balcony = !street && (modern ? seed > 0.45 && mod(column, 2.0) < 0.5
    : level < 3.5 && fract(seed * 5.7) < 0.4);

  float side = front ? width * 0.5 - 0.28 : modern ? (balcony ? width * 0.42 : street ? 1.1 : 0.85) : street ? 0.72 : 0.52;
  float low = front ? 0.30 : street ? 0.10 : balcony ? 0.08 : modern ? 0.80 : 0.62;
  float high = front ? 2.55 : street ? 2.55 : modern ? 2.25 : 2.62;
  float pane = band(u, -side, side, soft) * band(v, low, high, soft);

  // Le renfoncement de la fenêtre porte une ombre selon le soleil.
  vec3 along = vec3(vFace.z, 0.0, -vFace.x);
  float face = dot(sunWay, vFace);
  float deep = modern && balcony ? 1.1 : 0.20;
  float recess = 0.0;
  if (face > 0.02) {
    float slide = clamp(deep * dot(sunWay, along) / face, -side * 2.0, side * 2.0);
    float drop = clamp(deep * sunWay.y / face, 0.0, high - low);
    float sunny = band(u, -side + max(-slide, 0.0), side - max(slide, 0.0), soft) * step(v, high - drop);
    recess = 1.0 - sunny;
  }

  // Encadrement, appui et volets.
  float frame = band(u, -side - 0.15, side + 0.15, soft) * band(v, low - 0.05, high + 0.17, soft);
  vec3 wall = base * (1.0 + (modern ? -0.06 : 0.12) * frame);
  float sill = band(u, -side - 0.2, side + 0.2, soft) * band(v, low - 0.13, low, soft);
  if (!street) wall *= 1.0 + 0.16 * sill - 0.25 * band(u, -side - 0.2, side + 0.2, soft) * band(v, low - 0.24, low - 0.13, soft);
  if (!modern && !street) {
    float shut = step(0.93, other); // volets fermés
    float leaf = max(band(abs(u), side + 0.03, side + 0.50, soft), shut * band(abs(u), 0.0, side, soft)) * band(v, low, high, soft);
    float paint = fract(seed * 23.1);
    vec3 wood = paint < 0.22 ? vec3(0.33, 0.40, 0.40) : paint < 0.42 ? vec3(0.42, 0.33, 0.23)
      : paint < 0.60 ? vec3(0.47, 0.52, 0.45) : paint < 0.8 ? vec3(0.66, 0.63, 0.56) : vec3(0.36, 0.42, 0.50);
    wood *= 1.0 - 0.28 * fine * smoothstep(0.35, 0.65, abs(fract(v / 0.09) - 0.5) * 2.0);
    float has = step(0.3, fract(seed * 13.7));
    wall = mix(wall, wood, leaf * has);
    pane *= 1.0 - shut * has;
  }

  // Vitre : intérieur sombre ou rideau, menuiserie, reflet du ciel.
  float drape = !front && other < 0.38 ? 1.0 : 0.0;
  vec3 room = mix(vec3(0.035, 0.040, 0.045), vec3(0.42, 0.40, 0.36), drape * (0.82 + 0.18 * grain(vec2(u * 11.0, 0.0))));
  if (front) room = mix(vec3(0.05), vec3(0.34, 0.27, 0.21), grain(vec2(u * 3.0 + dice * 90.0, v * 2.4)) * 0.8);
  room *= 1.0 - 0.55 * recess;
  float wide = side;
  float bars = 1.0 - smoothstep(0.025, 0.035 + soft, abs(fract(u / wide + 0.5) - 0.5) * wide);
  bars = max(bars, 1.0 - smoothstep(0.045, 0.06 + soft, min(side - abs(u), min(v - low, high - v))));
  if (!modern && !front) bars = max(bars, 1.0 - smoothstep(0.02, 0.03 + soft, abs(v - mix(low, high, 0.68))));
  float dark = front || modern ? 0.16 : 0.66;
  room = mix(room, vec3(dark) * (1.0 - 0.4 * recess), bars * pane * (1.0 - smoothstep(0.12, 0.4, sharp)));
  vec3 lean = normalize(vFace + vec3(dice - 0.5, (other - 0.5) * 0.7, fract(dice * 31.0) - 0.5) * 0.035);
  vec3 bounce = reflect(look, lean);
  float fresnel = 0.07 + 0.93 * pow(1.0 - clamp(-dot(look, lean), 0.0, 1.0), 5.0);
  shine = skyToward(bounce) * fresnel * (1.0 - bars * 0.8);

  float share = 2.0 * side * (high - low) / (width * storey);
  vec3 drawn = mix(wall, room, pane);

  // Garde-corps en fer forgé, ou loggias des immeubles récents.
  if (balcony) {
    float reach = modern ? width * 0.5 : side + 0.42;
    float slab = band(u, -reach, reach, soft) * band(v, -0.02, 0.12, soft);
    float shade = band(u, -reach, reach, soft) * band(v, storey - 0.55, storey, soft);
    drawn = mix(drawn, base * 1.08, slab);
    if (modern) {
      float wallet = band(u, -reach, reach, soft) * band(v, 0.12, 1.05, soft);
      drawn = mix(drawn, seed > 0.72 ? vec3(0.42, 0.47, 0.49) : base * 1.05, wallet);
      pane *= 1.0 - wallet;
    } else {
      float rail = band(u, -reach, reach, soft) * band(v, 0.12, 1.02, soft);
      float rods = mix(0.34, 1.0 - smoothstep(0.012, 0.02 + soft, abs(fract(u / 0.13) - 0.5) * 0.13), fine);
      rods = max(rods, band(v, 0.97, 1.02, soft));
      drawn = mix(drawn, vec3(0.05), rail * rods * 0.9);
      pane *= 1.0 - rail * rods * 0.9;
    }
    drawn *= 1.0 - 0.18 * shade;
  }
  if (front) {
    // Bandeau d'enseigne et store, une couleur par boutique.
    float sign_ = band(u, -width * 0.5 + 0.12, width * 0.5 - 0.12, soft) * band(v, 2.68, 3.18, soft);
    vec3 brand = other < 0.3 ? vec3(0.10, 0.11, 0.12) : other < 0.45 ? vec3(0.36, 0.08, 0.07)
      : other < 0.6 ? vec3(0.07, 0.17, 0.14) : other < 0.75 ? vec3(0.10, 0.15, 0.26) : vec3(0.62, 0.58, 0.50);
    drawn = mix(drawn, brand, sign_);
    glow += brand * sign_ * night * open * 0.5;
  }

  base = mix(mix(wall, room, share), drawn, clear);
  shine *= mix(share * 0.6, pane, clear);
  float lit = front ? max(open, step(dice, 0.25)) * 1.25 : step(dice, awake);
  vec3 lamp = front ? mix(vec3(1.0, 0.82, 0.62), vec3(0.92, 0.95, 1.0), other)
    : mix(vec3(1.0, 0.52, 0.20), vec3(1.0, 0.80, 0.52), other);
  float inside = 0.55 + 0.45 * smoothstep(low, high, v);
  inside *= 1.0 - bars * 0.75 * clear;
  glow += lamp * lit * night * mix(share, pane, clear) * inside * (0.35 + 0.9 * fract(dice * 91.0));
  return base;
}
`;

const PLACE = /* glsl */ `
vec2 cityUv = (vec2(vSpot.x, -vSpot.z) - cityCentre) / citySize + 0.5;
vec3 cityGlow = vec3(0.0);
vec3 cityShine = vec3(0.0);
vec3 look = normalize(vSpot - cameraPosition);
float aboveStreet = max(vSpot.y - vFoot, 0.0);
vec2 street = cityUv + vec2(vFace.x, -vFace.z) * 1.6 / citySize;
vec3 skyShare = texture2D(skyView, street).rgb;
float openSky;
// Un mur ne voit que la moitié du ciel : on ne compte que ce que la rue lui retire.
float wallSky = mix(skyShare.r, skyShare.g, clamp(aboveStreet / 9.0, 0.0, 1.0));
wallSky = min(1.0, mix(wallSky, 1.0, smoothstep(9.0, 26.0, aboveStreet)) * 1.55);
`;

const PAINT = /* glsl */ `
if (abs(vFace.y) < 0.2 && vWall.y > 0.0) {
  float shop = texture2D(places, cityUv + vec2(vFace.x, -vFace.z) * 3.0 / citySize).g;
  diffuseColor.rgb = facade(look, shop, cityGlow, cityShine);
  openSky = wallSky;
  cityShine *= 0.35 + 0.65 * openSky;
} else {
  vec2 near = (vec2(vSpot.x, -vSpot.z) - tileBox.xy) / tileBox.zw;
  vec3 far = texture2D(overview, cityUv).rgb;
  vec3 close = texture2D(detail, near).rgb;
  bool inside = all(greaterThan(near, vec2(0.0))) && all(lessThan(near, vec2(1.0)));
  vec3 photo = mix(far, close, inside ? hasDetail : 0.0);
  float size = max(fwidth(vSpot.x), fwidth(vSpot.z));
  if (vFoot > vSpot.y - 0.02) {
    openSky = skyShare.r;
    photo *= 1.0 + (grain(vSpot.xz * 6.0) + grain(vSpot.xz * 17.0) - 1.0) * 0.16 * (1.0 - smoothstep(0.06, 0.25, size));
    float water = texture2D(places, cityUv).r;
    if (water > 0.5) {
      vec2 swell = vec2(grain(vSpot.xz * 0.55 + time * 0.35), grain(vSpot.zx * 0.62 - time * 0.3)) - 0.5;
      swell += (vec2(grain(vSpot.xz * 2.1 - time * 0.8), grain(vSpot.zx * 2.4 + time * 0.7)) - 0.5) * 0.5;
      vec3 up = normalize(vec3(swell.x * 0.13, 1.0, swell.y * 0.13));
      vec3 bounce = reflect(look, up);
      bounce.y = abs(bounce.y);
      float fresnel = 0.03 + 0.97 * pow(1.0 - max(dot(-look, up), 0.0), 5.0);
      photo = mix(photo * 0.45, vec3(0.035, 0.055, 0.045), 0.6);
      cityShine = skyToward(bounce) * fresnel;
    }
  } else {
    openSky = skyShare.b;
    // Tuiles canal : rangs dans la pente, visibles de près seulement.
    float slope = length(vFace.xz);
    float ripple = 1.0 - smoothstep(0.05, 0.16, size);
    if (slope > 0.17 && photo.r > photo.b * 1.35 && ripple > 0.0) {
      vec2 down = vFace.xz / slope;
      float across = dot(vSpot.xz, vec2(-down.y, down.x));
      float row = dot(vSpot.xz, down) / 0.34;
      float curve = sin(across * 6.2832 / 0.23);
      float lap = smoothstep(0.75, 1.0, fract(row));
      photo *= 1.0 + ripple * (0.20 * curve - 0.18 * lap + 0.14 * (hash(floor(vec2(across / 0.23, row))) - 0.5));
    }
  }
  diffuseColor.rgb = photo;
}
`;

// Façade photographiée depuis la rue. `marks` : part vitrée, tirage au sort de la fenêtre,
// et endroits où la photo est trop encombrée : on laisse alors voir la façade dessinée.
const PHOTO = /* glsl */ `
vec3 marks_ = texture2D(marks, vPhoto).rgb;
if (marks_.b < 0.5) discard;
diffuseColor.rgb = texture2D(photo, vPhoto).rgb * 1.15;
openSky = wallSky;
{
  float dice = marks_.g;
  float shop = texture2D(places, cityUv + vec2(vFace.x, -vFace.z) * 3.0 / citySize).g;
  bool front = shop > 0.35 && aboveStreet < 3.6;
  float lit = front ? max(open, step(dice, 0.25)) * 1.1 : step(dice, awake);
  vec3 lamp = front ? vec3(1.0, 0.86, 0.68) : mix(vec3(1.0, 0.52, 0.20), vec3(1.0, 0.80, 0.52), fract(dice * 57.0));
  // Les montants, plus clairs sur la photo, restent visibles devant la lumière.
  float frame = smoothstep(0.25, 0.6, dot(diffuseColor.rgb, vec3(0.3, 0.5, 0.2)));
  cityGlow = lamp * lit * night * marks_.r * (1.0 - 0.7 * frame) * (0.35 + 0.8 * fract(dice * 91.0));
  float fresnel = 0.04 + 0.96 * pow(1.0 - clamp(-dot(look, vFace), 0.0, 1.0), 5.0);
  cityShine = skyToward(reflect(look, vFace)) * fresnel * marks_.r * openSky * 0.6;
}
`;

const GLOW = /* glsl */ `
{
  float lamps = texture2D(lampLight, street).r;
  lamps *= lamps * night * exp(-aboveStreet / 6.5);
  totalEmissiveRadiance += cityGlow + cityShine + diffuseColor.rgb * lamps * vec3(1.9, 1.12, 0.52);
}
`;

// L'ombre portée arrête le soleil ; ceci arrête la lumière du ciel dans les rues et les cours,
// en gardant un peu de soleil renvoyé par les façades.
const SHADE = /* glsl */ `
{
  float share = mix(0.20, 1.0, openSky);
  vec3 warm = mix(vec3(1.10, 0.97, 0.84), vec3(1.0), openSky);
  reflectedLight.indirectDiffuse *= share * warm;
}
`;

/** Matière partagée par le sol et les bâtiments d'une tuile. */
export function cityMaterial(shared, tileBox) {
  const own = { detail: { value: null }, hasDetail: { value: 0 }, tileBox: { value: tileBox } };
  const material = breathe(new MeshLambertMaterial(), 'city', (shader) => {
    Object.assign(shader.uniforms, shared, own);
    shader.vertexShader = VERTEX + shader.vertexShader.replace('#include <begin_vertex>', /* glsl */ `
      #include <begin_vertex>
      vSpot = (modelMatrix * vec4(position, 1.0)).xyz;
      vFace = normal;
      vFoot = foot * UNIT;
      vWall = wall * UNIT;
      vCode = code;
    `).replaceAll('UNIT', '0.02');
    shader.fragmentShader = FRAGMENT + shader.fragmentShader
      .replace('#include <color_fragment>', PLACE + PAINT)
      .replace('#include <emissivemap_fragment>', GLOW)
      .replace('#include <aomap_fragment>', SHADE);
  });
  material.userData = own;
  return material;
}

/** Matière d'une façade habillée d'une photo ; même lumière, même nuit que le reste de la ville. */
export function photoMaterial(shared, photo, marks) {
  // Les murs coïncident avec ceux de la maquette : la photo doit passer devant.
  const material = new MeshLambertMaterial({ polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -12 });
  return breathe(material, 'photo', (shader) => {
    Object.assign(shader.uniforms, shared, { photo: { value: photo }, marks: { value: marks } });
    shader.vertexShader = `${VERTEX} attribute vec2 place; varying vec2 vPhoto;\n${shader.vertexShader.replace('#include <begin_vertex>', /* glsl */ `
      #include <begin_vertex>
      vSpot = (modelMatrix * vec4(position, 1.0)).xyz;
      vFace = normal;
      vFoot = foot * 0.02;
      vPhoto = place;
      vWall = vec4(0.0);
      vCode = 0.0;
    `)}`;
    shader.fragmentShader = `${FRAGMENT} uniform sampler2D photo; uniform sampler2D marks; varying vec2 vPhoto;\n${shader.fragmentShader
      .replace('#include <color_fragment>', PLACE + PHOTO)
      .replace('#include <emissivemap_fragment>', GLOW)
      .replace('#include <aomap_fragment>', SHADE)}`;
  });
}
