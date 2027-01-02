import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DAY_TYPES,
  chooseDefaultDayType,
  describeDeparture,
  directionLabels,
  formatDelayTag,
  nextDepartureIndex,
  formatMinute,
  formatObservedDate,
  lineTone,
  parseDeparture,
  recommendedMinute,
} from '../web/ponctualite/format.js';

test('règle d’affichage stricte selon 0, 1, 3, 9 et 10 jours observés', () => {
  // 0 jour : horaire prévu seul, pas de nuage, pas d'heure habituelle.
  const d0 = describeDeparture(parseDeparture([480, 0, 0]));
  assert.equal(d0.planned, '8:00');
  assert.equal(d0.trueTime, null);
  assert.equal(d0.showCloud, false);
  assert.match(d0.plain, /pas encore été observé/);
  assert.doesNotMatch(d0.plain, /9 jours sur 10/);

  // 1 jour : il suffit, et la phrase dit qu'il est seul.
  const d1 = describeDeparture(parseDeparture([480, 1, 0, 130, 130, 130, [130], [0]], ['2027-01-11']));
  assert.equal(d1.trueTime, '8:02');
  assert.equal(d1.showCloud, true);
  assert.equal(d1.plain, 'Sois à l’arrêt à 8:00, l’heure prévue. Le seul jour observé, il est passé à 8:02.');

  // 3 jours : heure habituelle + nuage + bornes réelles (min/max), jamais « 9 jours sur 10 ».
  const dep3 = parseDeparture(
    [480, 3, 0, 60, -10, 180, [-15, 60, 185], [0, 1, 2]],
    ['2027-01-11', '2027-01-12', '2027-01-13'],
  );
  const d3 = describeDeparture(dep3);
  assert.equal(d3.showCloud, true);
  assert.equal(d3.trueTime, '8:01');
  assert.match(d3.plain, /Sois à l’arrêt à 7:59/);
  assert.match(d3.plain, /Sur les 3 jours observés, il est passé entre 7:59 et 8:04/);
  assert.doesNotMatch(d3.plain, /9 jours sur 10/);

  // 9 jours : toujours bornes réelles, jamais « 9 jours sur 10 ».
  const delays9 = [0, 30, 60, 60, 90, 120, 120, 150, 180];
  const dates9 = delays9.map((_, i) => `2027-01-${String(10 + i).padStart(2, '0')}`);
  const dep9 = parseDeparture([510, 9, 0, 90, 15, 170, delays9, delays9.map((_, i) => i)], dates9);
  const d9 = describeDeparture(dep9);
  assert.equal(d9.showCloud, true);
  assert.equal(d9.trueTime, '8:31');
  assert.match(d9.plain, /Sur les 9 jours observés, il est passé entre 8:30 et 8:33/);
  assert.doesNotMatch(d9.plain, /9 jours sur 10/);

  // 10 jours : mention « 9 jours sur 10 » autorisée + nombre de jours toujours visible.
  const delays10 = [-20, 0, 30, 60, 60, 90, 120, 120, 150, 240];
  const dates10 = delays10.map((_, i) => `2027-01-${String(10 + i).padStart(2, '0')}`);
  const dep10 = parseDeparture([480, 10, 0, 75, -15, 210, delays10, delays10.map((_, i) => i)], dates10);
  const d10 = describeDeparture(dep10);
  assert.equal(d10.showCloud, true);
  assert.equal(d10.trueTime, '8:01');
  assert.match(d10.plain, /Sois à l’arrêt à 7:59 pour l’avoir 9 jours sur 10/);
  assert.match(d10.plain, /après 8:03 \(10 jours observés\)/);
});

test('un tram toujours en retard ne fait jamais conseiller une heure après l’horaire', () => {
  const few = describeDeparture(parseDeparture([1470, 2, 0, 200, 130, 340, [130, 340], [0, 1]], ['2027-01-11', '2027-01-12']));
  assert.equal(few.plain, 'Sois à l’arrêt à 0:30, l’heure prévue. Sur les 2 jours observés, il est passé entre 0:32 et 0:36.');
  const delays = Array.from({ length: 12 }, () => 150);
  const many = describeDeparture(parseDeparture([480, 12, 0, 150, 120, 300, delays, delays.map((_, i) => i)]));
  assert.equal(many.plain, 'Sois à l’arrêt à 8:00, l’heure prévue. Le plus souvent, il passe entre 8:02 et 8:05 (12 jours observés).');
});

test('l’heure conseillée est arrondie vers le bas à la minute, sans dépasser l’horaire', () => {
  assert.equal(formatMinute(recommendedMinute(480, -15)), '7:59');
  assert.equal(formatMinute(recommendedMinute(480, -60)), '7:59');
  assert.equal(formatMinute(recommendedMinute(480, -61)), '7:58');
  assert.equal(formatMinute(recommendedMinute(480, 0)), '8:00');
  assert.equal(formatMinute(recommendedMinute(480, 59)), '8:00');
  assert.equal(formatMinute(recommendedMinute(480, 60)), '8:00');
  assert.equal(formatMinute(recommendedMinute(480, 119)), '8:00');
  // Passage à minuit : 0:00 (1440) avec 10 s d'avance -> 23:59.
  assert.equal(formatMinute(recommendedMinute(1440, -10)), '23:59');
  assert.equal(formatMinute(1455), '0:15');
});

test('libellés de direction, dates, couleurs de ligne et sélection du type de jour', () => {
  assert.equal(DAY_TYPES.length, 10);
  const nameOf = (id) => id.toUpperCase();
  const series = (next, termini, ...ranks) => ({ next, termini, departures: ranks.map((rank, i) => [i, 0, rank]) });
  // Terminus rares absents du bouton ; ceux du même sens réunis.
  assert.deepEqual(
    directionLabels([series('b', ['j', 'n', 'z'], 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 2), series('c', ['c'], 0)], nameOf),
    ['Vers J · N', 'Vers C'],
  );
  // Boucle : même terminus des deux côtés.
  assert.deepEqual(
    directionLabels([series('a', ['g'], 0), series('l', ['g'], 0)], nameOf),
    ['Vers A', 'Vers L'],
  );
  assert.deepEqual(
    directionLabels([{ ...series('a', ['g'], 0), loop: 'A' }, { ...series('l', ['g'], 0), loop: 'B' }], nameOf),
    ['Sens A', 'Sens B'],
  );

  assert.match(formatObservedDate('2026-12-27'), /27.*2026/);
  assert.equal(formatDelayTag(0), 'à l’heure');
  assert.equal(formatDelayTag(125), '+2 min');
  assert.equal(formatDelayTag(-15), '−1 min');

  assert.equal(lineTone({ color: '#005CA9' }), '#4aa3ff');
  assert.match(lineTone({ color: '#112233' }), /^#[0-9a-f]{6}$/);

  assert.equal(
    chooseDefaultDayType({ today: 'week_break', types: { week: [{}], week_break: [{}] } }),
    'week_break',
  );
  assert.equal(
    chooseDefaultDayType({ today: 'holiday', types: { saturday: [{}] } }),
    'saturday',
  );
});

test('« Maintenant » choisit le prochain départ encore à venir', () => {
  const departures = [
    { minute: 480, hasStats: true, typical: 180 },
    { minute: 490, hasStats: false },
    { minute: 1470, hasStats: false },
  ];
  assert.equal(nextDepartureIndex(departures, 482), 0); // prévu à 8:00, mais passe d'habitude à 8:03
  assert.equal(nextDepartureIndex(departures, 484), 1);
  assert.equal(nextDepartureIndex(departures, 1450), 2); // après minuit
  assert.equal(nextDepartureIndex(departures, 1500), 2);
});
