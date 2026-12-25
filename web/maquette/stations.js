// Stations de tram : quais et abris relevés dans OpenStreetMap (voir tools/build_stations.py),
// équipés d'un mobilier dessiné pour la maquette, sans logo.
import * as THREE from '../vendor/three/three.module.min.js';
import { Facets } from './monuments.js';

const RISE = 0.28; // m ; hauteur du quai au-dessus du rail
const GREY = '#8d9196';
const plan = fetch(new URL('stations.json', import.meta.url)).then((r) => (r.ok ? r.json() : []), () => []);

const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const middle = (list) => list.reduce(([x, z], p) => [x + p[0] / list.length, z + p[1] / list.length], [0, 0]);

/** Boîte tournée : `u` est sa longueur au sol, `v` sa profondeur. */
function box(facets, [x, z], [ux, uz], long, deep, low, high, color) {
  const corner = (s, t, y) => [x + (ux * long * s - uz * deep * t) / 2, y, z + (uz * long * s + ux * deep * t) / 2];
  const ring = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  ring.forEach(([s, t], i) => {
    const [p, q] = ring[(i + 1) % 4];
    facets.quad(corner(s, t, low), corner(p, q, low), corner(p, q, high), corner(s, t, high), color);
  });
  facets.quad(...ring.map(([s, t]) => corner(s, t, high)), color);
}

function platform({ body, light }, { inner, outer, shelters }, level, tints) {
  const near = inner.map(([x, z]) => [x, level(x, z) + RISE, z]);
  // Le quai est plat en travers : son bord extérieur est à la hauteur du bord de la voie.
  const far = outer.map(([x, z], i) => [x, near[i][1], z]);
  const down = ([x, y, z]) => [x, y - 0.9, z];
  for (let i = 1; i < near.length; i += 1) {
    const cut = (p, share) => mix(near[p], far[p], share);
    const wide = Math.hypot(near[i][0] - far[i][0], near[i][2] - far[i][2]);
    const [edge, strip] = [Math.min(0.2, 0.12 / wide + 0.02), Math.min(0.5, 0.7 / wide)];
    body.quad(near[i - 1], near[i], cut(i, edge), cut(i - 1, edge), '#c9c6bf');
    body.quad(cut(i - 1, edge), cut(i, edge), cut(i, strip), cut(i - 1, strip), '#ece9e0');
    body.quad(cut(i - 1, strip), cut(i, strip), far[i], far[i - 1], '#a9a59d');
    body.quad(near[i - 1], near[i], down(near[i]), down(near[i - 1]), '#8b8881');
    body.quad(far[i - 1], far[i], down(far[i]), down(far[i - 1]), '#8b8881');
  }
  for (const i of [0, near.length - 1]) body.quad(near[i], far[i], down(far[i]), down(near[i]), '#8b8881');

  const [front, back] = [middle(inner), middle(outer)];
  const floorAt = ([x, z]) => near.reduce((best, p) => (Math.hypot(p[0] - x, p[2] - z) < Math.hypot(best[0] - x, best[2] - z) ? p : best))[1];
  for (const { place, u, long, deep } of shelters) {
    const y = floorAt(place);
    const v = [-u[1], u[0]];
    const side = v[0] * (back[0] - front[0]) + v[1] * (back[1] - front[1]) > 0 ? 1 : -1; // côté opposé à la voie
    const on = (along, across) => [place[0] + u[0] * along + v[0] * across * side, place[1] + u[1] * along + v[1] * across * side];
    const grand = deep > 3;
    const top = y + (grand ? 3.6 : 2.55);
    box(body, place, u, long, deep, top, top + 0.14, '#e4e5e4');
    const rear = grand ? 0 : deep / 2 - 0.15;
    const posts = Math.max(2, Math.round(long / 4) + 1);
    for (let i = 0; i < posts; i += 1) box(body, on((i / (posts - 1) - 0.5) * (long - 0.5), rear), u, 0.12, 0.12, y, top, '#4a4f55');
    const glass = Math.min(long - 0.6, grand ? 9 : 14);
    const [a, b] = [on(-glass / 2, rear), on(glass / 2, rear)];
    body.quad([a[0], y + 0.25, a[1]], [b[0], y + 0.25, b[1]], [b[0], y + 2.2, b[1]], [a[0], y + 2.2, a[1]], '#9fb4bb');
    box(body, on(0, rear - 0.4), u, Math.min(glass * 0.6, 4), 0.38, y + 0.42, y + 0.5, '#8a6a4a');
    // Sol éclairé par l'abri : de la couleur du quai le jour, chaud la nuit.
    const pool = Math.min(deep, 2.4);
    box(light, on(0, rear - (grand ? 0 : pool / 2)), u, long - 0.4, pool, y - 0.1, y + 0.03, '#a9a59d');
    box(light, on(0, rear - 0.35), u, long - 0.8, 0.12, top - 0.05, top - 0.01, '#fff1d6');
  }

  // Au bout du quai, un totem aux couleurs des lignes ; à côté, le distributeur de titres.
  const last = near.length - 1;
  const spot = (i, share) => { const p = mix(near[i], far[i], share); return [p[0], p[2]]; };
  const way = [near[1][0] - near[0][0], near[1][2] - near[0][2]];
  const size = Math.hypot(...way);
  const along = way.map((c) => c / size);
  const [sign, y] = [spot(1, 0.75), near[1][1]];
  box(body, sign, along, 0.5, 0.16, y, y + 3.2, '#3a3f45');
  tints.forEach((tint, i) => box(light, sign, along, 0.52, 0.2, y + 2.6 - i * 0.5, y + 3.02 - i * 0.5, tint));
  box(body, spot(Math.min(2, last), 0.8), along, 0.75, 0.6, near[Math.min(2, last)][1], near[Math.min(2, last)][1] + 1.75, '#5a6067');
}

/** Stations d'un quartier. `level` : altitude du rail ; `colors` : couleur de chaque ligne. */
export async function stationsIn(contains, locate, level, colors) {
  const parts = { body: new Facets({ glow: 0.3 }), light: new Facets({ glow: 0.95 }) };
  for (const { lines, inner, outer, shelters } of await plan) {
    const near = inner.map((p) => locate(...p));
    if (!contains(...middle(near))) continue;
    platform(parts, {
      inner: near,
      outer: outer.map((p) => locate(...p)),
      shelters: shelters.map(([east, north, angle, long, deep]) => {
        const turn = THREE.MathUtils.degToRad(angle);
        return { place: locate(east, north), u: [Math.cos(turn), -Math.sin(turn)], long, deep };
      }),
    }, (x, z) => level(lines, x, z), lines.map((line) => colors.get(line) ?? GREY));
  }
  if (!parts.body.points.length) return [];
  const [body, light] = [parts.body.mesh(), parts.light.mesh()];
  light.castShadow = false;
  return [body, light];
}
