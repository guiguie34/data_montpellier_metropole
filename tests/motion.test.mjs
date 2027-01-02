import assert from 'node:assert/strict';
import { test } from 'node:test';

import { follow } from '../web/motion.js';

const line = { paths: [[[3.8, 43.6], [3.9, 43.6]]] };
const motionFrom = (distance, speed) => ({
  path: 0, backwards: false, start: 0, step: 5,
  distances: Array.from({ length: 20 }, (_, i) => distance + speed * 5 * i),
});

test('un tram affiché trop en avance ralentit, sans se figer ni reculer', () => {
  const ahead = follow(line, motionFrom(300, 10), null, false, 0);
  ahead.advance(0, 0);
  const late = follow(line, motionFrom(100, 10), ahead, false, 0);
  let previous = late.distance;
  for (let t = 0; t < 10; t += 0.1) {
    late.advance(t, 0.1);
    assert.ok(late.distance - previous > 0.3, 'le tram doit avancer');
    assert.ok(late.distance - previous < 1, 'mais moins vite que prévu');
    previous = late.distance;
  }
  for (let t = 10; t < 60; t += 0.1) late.advance(t, 0.1);
  assert.ok(Math.abs(late.distance - late.target(60).distance) < 15, 'il finit par être rattrapé');
});

test('un tram en avance attend quand le mouvement prévu est à l’arrêt', () => {
  const ahead = follow(line, motionFrom(300, 0), null, false, 0);
  ahead.advance(0, 0);
  const waiting = follow(line, motionFrom(100, 0), ahead, false, 0);
  for (let t = 0; t < 5; t += 0.1) waiting.advance(t, 0.1);
  assert.equal(waiting.distance, 300);
});

test('un tram retenu à quai y revient s’il avait été affiché plus loin', () => {
  const ahead = follow(line, motionFrom(300, 0), null, false, 0);
  ahead.advance(0, 0);
  const held = follow(line, { ...motionFrom(100, 0), held: true }, ahead, false, 0);
  held.advance(0, 0.1);
  assert.ok(held.distance < 300 && held.distance > 290, 'en douceur');
  for (let t = 0; t < 30; t += 0.1) held.advance(t, 0.1);
  assert.ok(Math.abs(held.distance - 100) < 2);
});

test('un bus qui évite un détour du tracé passe d’un bout à l’autre sans y entrer', () => {
  const metre = 0.1 / 8053; // degrés de longitude à cette latitude
  const motion = { ...motionFrom(0, 0), distances: [900, 950, 1000, 1850, 1900, 1950], skip: [1000, 1800] };
  const bus = follow(line, motion, null, false, 0);
  bus.advance(0, 0);
  const places = [];
  for (let t = 0; t < 25; t += 0.1) {
    bus.advance(t, 0.1);
    places.push((bus.place().point[0] - 3.8) / metre);
  }
  assert.ok(places.every((place) => place < 1001 || place > 1799), 'jamais dans le détour');
  assert.ok(Math.abs(places.at(-1) - 1950) < 20);
  assert.ok(Math.abs(bus.target(12.5).speed - 10) < 0.01, 'à sa vitesse habituelle');
});
