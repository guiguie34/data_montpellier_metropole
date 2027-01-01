import assert from 'node:assert/strict';
import test from 'node:test';
import { lanesOf, summarize } from '../web/panel.js';
import { buildThread } from '../web/thread.js';

// Un fil d'ouest en est : 0,001° de longitude fait environ 80 m ici.
const way = (...points) => points.flatMap(([lon, lat], i) => {
  if (!i) return [[lon, lat]];
  const [a, b] = points[i - 1];
  return Array.from({ length: 50 }, (_, k) => [a + ((lon - a) * (k + 1)) / 50, b + ((lat - b) * (k + 1)) / 50]);
});
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 0.01, `${actual} au lieu de ${expected}`);

test('un aller et son retour font un seul fil, sans branche', () => {
  const go = way([3.8, 43.6], [3.9, 43.6]);
  const thread = buildThread([go, [...go].reverse()], [{ name: 'Ouest', lon: 3.8, lat: 43.6 }, { name: 'Est', lon: 3.9, lat: 43.6 }]);
  assert.equal(thread.branches.length, 0);
  assert.equal(thread.rows, 1);
  assert.deepEqual([thread.startName, thread.endName], ['Ouest', 'Est']);
  const east = thread.place([3.825, 43.6001], 90);
  near(east.x, 0.25);
  assert.equal(east.forward, true);
  assert.equal(thread.place([3.825, 43.6], 270).forward, false);
  assert.equal(thread.place([3.825, 43.6], null).forward, null);
});

test('une fourche à chaque bout donne deux branches, dans les deux sens de tracé', () => {
  const trunk = way([3.8, 43.6], [3.9, 43.6]);
  const east = way([3.8, 43.6], [3.88, 43.6], [3.88, 43.59]); // quitte le tronc à 80 %
  const west = way([3.9, 43.6], [3.82, 43.6], [3.82, 43.61]); // tracée à l'envers, le quitte à 20 %
  const thread = buildThread([trunk, east, west, [...east].reverse()]);
  assert.equal(thread.branches.length, 2); // le retour n'ajoute rien
  assert.equal(thread.rows, 2);
  const byEnd = Object.fromEntries(thread.branches.map((b) => [b.atStart, b]));
  near(byEnd.true.from, 0.2);
  near(byEnd.false.from, 0.8);
  // Sur la branche est, vers le sud : on s'éloigne du centre, donc vers la droite du fil.
  const out = thread.place([3.88, 43.595], 180);
  assert.equal(out.row, 1);
  assert.equal(out.forward, true);
  assert.ok(out.x > 0.8);
  // Sur la branche ouest, vers le nord : vers la gauche du fil.
  assert.equal(thread.place([3.82, 43.605], 0).forward, false);
});

test('une boucle de terminus n’est pas une branche, et une ligne sans tracé n’a pas de fil', () => {
  const trunk = way([3.8, 43.6], [3.9, 43.6]);
  const loop = way([3.8, 43.6], [3.899, 43.6], [3.899, 43.602]);
  assert.equal(buildThread([trunk, loop]).branches.length, 0);
  assert.equal(buildThread([]), null);
});

test('le résumé ignore les véhicules sans estimation et compte les vrais retards', () => {
  const tram = (crowding, index, delay) => ({ crowding, why: index == null ? null : { index }, delay });
  const all = summarize([tram('high', 90, 119), tram('high', 80, 60), tram('low', 10, -300), tram(null, null, null)]);
  assert.deepEqual([all.count, all.late, all.level], [4, 1, 'medium']);
  assert.equal(all.index, 60);
  assert.deepEqual(summarize([]), { count: 0, late: 0, level: null, index: null });
});

test('chaque sens a sa voie, son titre et ses véhicules', () => {
  const trunk = way([3.8, 43.6], [3.9, 43.6]);
  const branch = way([3.8, 43.6], [3.88, 43.6], [3.88, 43.59]);
  const stop = (name, lon, lat = 43.6) => ({ name, lon, lat });
  const thread = buildThread([trunk, branch], [stop('Juvignac', 3.8), stop('Pérols', 3.9), stop('Lattes', 3.88, 43.59)]);
  const tram = (headsign, bearing) => ({ headsign, bearing, lon: 3.84, lat: 43.6 });
  const [right, left] = lanesOf(thread, [tram('Pérols', 90), tram('Juvignac', 270), tram('Pérols', null), tram('Mosson', null)]);
  assert.deepEqual([right.title, left.title], ['Vers Lattes ou Pérols', 'Vers Juvignac']);
  // Sans cap, on suit la destination ; sans rien pour trancher, on ne montre pas un sens au hasard.
  assert.deepEqual([right.vehicles.length, left.vehicles.length], [2, 1]);
});

test('une ligne en boucle nomme ses sens A et B, même si un seul roule', () => {
  const trunk = way([3.8, 43.6], [3.9, 43.6]);
  const thread = buildThread([trunk], [{ name: 'Garcia Lorca', lon: 3.8, lat: 43.6 }, { name: 'Garcia Lorca', lon: 3.9, lat: 43.6 }]);
  const tram = (headsign, bearing) => ({ headsign, bearing, lon: 3.84, lat: 43.6 });
  assert.deepEqual(lanesOf(thread, [tram('Garcia Lorca A', 90)]).map((l) => l.title), ['Sens A', 'Sens B']);
  assert.deepEqual(lanesOf(thread, [tram('Garcia Lorca A', 270)]).map((l) => l.title), ['Sens B', 'Sens A']);
});
