// Les calculs de l'Élastique prennent des raccourcis pour s'ouvrir vite : ils doivent donner le même
// résultat que la méthode directe.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Journeys, WALK } from '../web/elastique/journeys.js';
import { SHEET, Sheet } from '../web/elastique/sheet.js';

let seed = 7;
const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
// Un centre dense et une campagne presque vide, comme la métropole.
const stations = Array.from({ length: 300 }, (_, i) => {
  const spread = i % 3 ? 3000 : 16000;
  return { x: (random() * 2 - 1) * spread, y: (random() * 2 - 1) * spread * 0.75, tram: i % 5 === 0 };
});

test('chaque point de la feuille garde ses huit arrêts les plus proches', () => {
  const sheet = new Sheet(stations, []);
  for (let n = 0; n < sheet.times.length; n += 1) {
    const x = SHEET.west + (n % sheet.columns) * SHEET.step;
    const y = SHEET.north + Math.floor(n / sheet.columns) * SHEET.step;
    assert.deepEqual([...sheet.true.slice(2 * n, 2 * n + 2)], [x, y]);
    if (n % 7) continue;
    const expected = stations.map((s) => Math.hypot(s.x - x, s.y - y) / WALK).sort((a, b) => a - b).slice(0, 8);
    expected.forEach((walk, k) => {
      const at = n * 8 + k;
      const s = stations[sheet.near[at]];
      assert.ok(Math.abs(sheet.walks[at] - walk) < 1e-3, `point ${n}, rang ${k}`);
      assert.ok(Math.abs(Math.hypot(s.x - x, s.y - y) / WALK - walk) < 1e-3, `point ${n}, arrêt ${k}`);
    });
  }
});

test('les passages sont lus par minute de départ, chaque course dans l’ordre', () => {
  const patterns = [{ line: 'A', stops: [0, 1, 2, 3] }, { line: 'B', stops: [3, 2, 4] }];
  const trips = [[1, 610, 0, 5], [0, 600, 0, 0, 10], [0, 605, 5, 0, 1]];
  const { dep, trip, from } = new Journeys({ patterns, trips }, stations, () => true);
  assert.deepEqual([...dep], [600, 600, 600, 605, 610, 610, 610, 610]);
  assert.deepEqual([...trip], [1, 1, 1, 2, 0, 0, 2, 2]);
  assert.deepEqual([...from], [0, 1, 2, 0, 3, 2, 1, 2]);
});

test('les arrêts reliés à pied sont ceux à moins de 500 m', () => {
  const { near } = new Journeys({ patterns: [], trips: [] }, stations, () => true);
  stations.forEach((a, i) => {
    const expected = stations.flatMap((b, j) => (i !== j && Math.hypot(a.x - b.x, a.y - b.y) < 500 ? [j] : []));
    assert.deepEqual(near[i].map(([j]) => j), expected);
  });
});
