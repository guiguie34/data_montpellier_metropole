import assert from 'node:assert/strict';
import test from 'node:test';

import { describePassage, formatDuration, isFrequent, waitBefore, waitSummary } from '../web/ponctualite/attente.js';

const DAYS = ['2027-01-11', '2027-01-12', '2027-01-13'];
/** Départ relevé les jours donnés ; un retard null est un jour sans relevé. */
function departure(minute, delaysMin) {
  const kept = delaysMin.map((d, i) => [d, DAYS[i]]).filter(([d]) => d !== null);
  return { minute, days: kept.length, hasStats: true, delays: kept.map(([d]) => d * 60), dates: kept.map(([, iso]) => iso) };
}

test('un retard partagé par le tram précédent se compense', () => {
  // 16 h 55 passé à 17 h 01, 17 h 00 passé à 17 h 05 : 4 minutes au lieu de 5.
  const list = [departure(1015, [6, 0, 0]), departure(1020, [5, 5, null])];
  const shared = waitBefore(list, 1, DAYS[0]);
  assert.equal(shared.verdict, 'made-up');
  assert.equal(shared.gap, 4);
  assert.equal(shared.plannedGap, 5);
  // Même retard, mais le précédent était à l'heure : l'attente double.
  const alone = waitBefore(list, 1, DAYS[1]);
  assert.equal(alone.verdict, 'hole');
  assert.equal(alone.gap, 10);
  assert.equal(waitBefore(list, 1, DAYS[2]), null);
});

test('à l’heure, attente allongée, et trams qui se suivent', () => {
  const list = [departure(600, [0, 0, 6]), departure(608, [1, 2, 1])];
  assert.equal(waitBefore(list, 1, DAYS[0]).verdict, 'same');
  assert.equal(waitBefore(list, 1, DAYS[1]).verdict, 'longer');
  assert.equal(waitBefore(list, 1, DAYS[2]).verdict, 'close');
});

test('le précédent est le dernier passé, même si deux trams se sont doublés', () => {
  const list = [departure(600, [0]), departure(606, [9]), departure(612, [1])];
  const wait = waitBefore(list, 2, DAYS[0]);
  assert.equal(wait.previous.index, 0);
  assert.equal(wait.gap, 13);
});

test('un départ non relevé ne passe pas pour une longue attente', () => {
  const list = [departure(600, [0]), departure(606, [null]), departure(612, [0])];
  assert.equal(waitBefore(list, 2, DAYS[0]).previous, null);
  assert.equal(waitSummary(list), null);
});

test('bilan : un décalage régulier ne fait pas attendre plus', () => {
  const shifted = [0, 1, 2, 3].map((i) => departure(600 + i * 6, [5, 5, 5]));
  const even = waitSummary(shifted);
  assert.equal(even.delay, 5);
  assert.equal(even.extraWait, 0);
  // Trams par deux : écarts de 2 et 10 minutes au lieu de 6, soit 4 min 20 d'attente moyenne au lieu de 3.
  const paired = waitSummary([departure(600, [0]), departure(606, [-4]), departure(612, [0])]);
  assert.ok(Math.abs(paired.extraWait - 4 / 3) < 1e-9);
});

test('bloc réservé aux passages rapprochés et assez observés', () => {
  const list = [departure(600, [0, 0, 0]), departure(615, [0, 0, 0]), departure(631, [0, 0, 0]), { minute: 640, days: 2, hasStats: false }];
  assert.deepEqual(list.map((_, i) => isFrequent(list, i)), [false, true, false, false]);
});

test('durées arrondies à dix secondes', () => {
  assert.equal(formatDuration(0.66), '40 s');
  assert.equal(formatDuration(5.5), '5 min 30');
  assert.equal(formatDuration(0.99), '1 min');
});

test('passage espacé : le retard du jour est dit en toutes lettres', () => {
  assert.equal(describePassage(0.9).detail, 'à l’heure prévue');
  assert.equal(describePassage(5.5).detail, '5 min 30 après l’heure prévue');
  assert.equal(describePassage(-2).detail, '2 min avant l’heure prévue');
});
