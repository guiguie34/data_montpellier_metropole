// Rames en circulation : chaque module suit la voie par ses deux extrémités.
import * as THREE from '../vendor/three/three.module.min.js';
import { breathe } from './air.js';
import { knows } from '../drawings.js';
import { carsOf, lineSign, texturesOf } from './rames.js';

const small = matchMedia('(max-width: 760px), (pointer: coarse)').matches;
const skins = new Map();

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

export class Tram {
  constructor(vehicle, line) {
    this.line = line.id;
    this.id = vehicle.id;
    const known = knows(vehicle.model?.name);
    const model = known ? vehicle.model.name : 'Citadis 302';
    const { total, cars } = carsOf(model);
    this.total = total;
    this.group = new THREE.Group();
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
    this.position = new THREE.Vector3();
  }

  /** Pose les caisses sur la voie. Seules les rames des quartiers chargés sont dessinées. */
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
