// Rames et Bustram en circulation : chaque caisse suit sa voie, ou ses deux essieux sur la route.
import * as THREE from '../vendor/three/three.module.min.js';
import { breathe } from './air.js';
import { knows } from '../drawings.js';
import { BUS, busGeometry, busSign, busTextures, knowsBus } from './bus.js';
import { carsOf, lineSign, texturesOf } from './rames.js';

const small = matchMedia('(max-width: 760px), (pointer: coarse)').matches;
const skins = new Map();
const BUS_TRACK = 1.1; // m ; demi-voie des pneus, pour repérer un bord de pont (ex. Pont Juvénal)
const BUS_EDGE = 0.9; // m ; dénivelé latéral au-delà duquel on reste sur le tablier haut

function skin(model, livery) {
  const key = `${model}|${livery}`;
  if (!skins.has(key)) {
    skins.set(key, breathe(new THREE.MeshPhongMaterial({
      ...texturesOf(model, livery, small),
      emissive: '#fff', emissiveIntensity: 0, specular: '#4a4a4a', shininess: 45, side: THREE.DoubleSide,
    }), 'rame'));
  }
  return skins.get(key);
}

function busSkin() {
  if (!skins.has('bus')) {
    skins.set('bus', breathe(new THREE.MeshPhongMaterial({
      ...busTextures(small),
      emissive: '#fff', emissiveIntensity: 0, specular: '#4a4a4a', shininess: 45,
    }), 'bus'));
  }
  return skins.get('bus');
}

const isBus = (vehicle, line) => knowsBus(vehicle.model?.name) || line.vehicle === 'bustram';

let halo;

/** Ombre douce sous la rame : les vraies ombres ne sont recalculées qu'avec le soleil. */
function shadowMaterial() {
  if (halo) return halo;
  const canvas = Object.assign(document.createElement('canvas'), { width: 64, height: 64 });
  const pen = canvas.getContext('2d');
  pen.filter = 'blur(7px)';
  pen.fillRect(14, 14, 36, 36);
  halo = new THREE.MeshBasicMaterial({
    map: new THREE.CanvasTexture(canvas), transparent: true, depthWrite: false, opacity: 0.75, fog: false,
    polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
  });
  return halo;
}

/** Hauteur de la route lissée le long du tracé ; sur un bord de pont, reste sur le tablier haut. */
function roadHeight(line, follower, city, offset) {
  const sample = (s) => {
    const [x, z] = city.place(...follower.place(s).point);
    const [bx, bz] = city.place(...follower.place(s - 1).point);
    const [ax, az] = city.place(...follower.place(s + 1).point);
    const [dx, dz] = [ax - bx, az - bz];
    const span = Math.hypot(dx, dz);
    const hc = city.railHeight(line, x, z);
    if (span < 0.05) return hc;
    const [nx, nz] = [(dz / span) * BUS_TRACK, (-dx / span) * BUS_TRACK];
    const [hl, hr] = [city.railHeight(line, x + nx, z + nz), city.railHeight(line, x - nx, z - nz)];
    return Math.abs(hl - hr) > BUS_EDGE ? Math.max(hc, hl, hr) : hc;
  };
  return 0.25 * sample(offset - 3) + 0.5 * sample(offset) + 0.25 * sample(offset + 3);
}

export class Tram {
  constructor(vehicle, line) {
    this.line = line.id;
    this.id = vehicle.id;
    this.group = new THREE.Group();
    this.position = new THREE.Vector3();
    if (isBus(vehicle, line)) {
      this.bus = true;
      this.total = BUS.length;
      const mesh = new THREE.Mesh(busGeometry(), busSkin());
      mesh.receiveShadow = true;
      const shade = new THREE.Mesh(new THREE.PlaneGeometry(BUS.length * 1.25, BUS.width * 1.65), shadowMaterial());
      shade.rotation.x = -Math.PI / 2;
      shade.position.set(BUS.length / 2, 0.08, 0);
      mesh.add(shade);
      mesh.add(busSign(line.name));
      mesh.userData.tram = this;
      this.group.add(mesh);
      this.mesh = mesh;
      return;
    }
    const known = knows(vehicle.model?.name);
    const model = known ? vehicle.model.name : 'Citadis 302';
    const { total, cars } = carsOf(model);
    this.total = total;
    const material = skin(model, (known && vehicle.model.livery) || 'white');
    this.cars = cars.map((car) => {
      const mesh = new THREE.Mesh(car.geometry, material);
      mesh.receiveShadow = true;
      const shade = new THREE.Mesh(new THREE.PlaneGeometry(car.length * 1.5, 4.8), shadowMaterial());
      shade.rotation.x = -Math.PI / 2;
      shade.position.set(car.length / 2, 0.12, 0);
      mesh.add(shade);
      mesh.userData.tram = this;
      this.group.add(mesh);
      return { ...car, mesh };
    });
    for (const car of [this.cars[0], this.cars.at(-1)]) car.mesh.add(lineSign(model, line.name));
  }

  /** Pose les caisses sur la voie, ou le bus par ses deux essieux sur la route. */
  move(follower, city) {
    const at = (offset) => {
      const [x, z] = city.place(...follower.place(offset).point);
      return new THREE.Vector3(x, 0, z);
    };
    const middle = at(0);
    middle.y = city.railHeight(this.line, middle.x, middle.z);
    this.position.copy(middle);
    this.known = city.exists(middle.x, middle.z);
    this.group.visible = Boolean(city.covers(middle.x, middle.z));
    if (!this.group.visible) return;
    if (this.bus) {
      const [frontAxle, backAxle] = BUS.axles;
      const [frontAt, backAt] = [BUS.length / 2 - frontAxle, BUS.length / 2 - backAxle];
      const front = at(frontAt);
      const back = at(backAt);
      front.y = roadHeight(this.line, follower, city, frontAt);
      back.y = roadHeight(this.line, follower, city, backAt);
      this.position.y = (front.y + back.y) / 2;
      const way = back.clone().sub(front);
      if (way.lengthSq() < 1) return;
      const length = way.length();
      this.mesh.position.copy(front).addScaledVector(way, -frontAxle / length);
      this.mesh.rotation.set(0, Math.atan2(-way.z, way.x), Math.asin(Math.max(-1, Math.min(1, way.y / length))), 'YZX');
      return;
    }
    for (const car of this.cars) {
      const front = at(this.total / 2 - car.start);
      const back = at(this.total / 2 - car.start - car.length);
      const [from, to] = car.reversed ? [back, front] : [front, back];
      from.y = city.railHeight(this.line, from.x, from.z);
      to.y = city.railHeight(this.line, to.x, to.z);
      car.mesh.position.copy(from);
      const way = to.clone().sub(from);
      if (way.lengthSq() < 1) continue; // terminus : la voie s'arrête sous la rame
      car.mesh.rotation.set(0, Math.atan2(-way.z, way.x), Math.asin(way.y / way.length()), 'YZX');
    }
  }
}

export function lightTrams(night) {
  for (const material of skins.values()) material.emissiveIntensity = night * 1.05;
}
