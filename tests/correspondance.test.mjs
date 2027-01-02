import assert from 'node:assert/strict';
import test from 'node:test';

import { chance, countByMargin, dayByDay, nextChoices, outcome, shares } from '../web/ponctualite/correspondance.js';

const DAYS = ['2027-01-11', '2027-01-12', '2027-01-13'];
const departure = (minute, delays, dates = DAYS) => ({
  minute, days: delays.length, hasStats: true, delays: delays.map((d) => d * 60), dates: dates.slice(0, delays.length),
});

test('un changement est tenu, sauvé par le retard du second, ou raté', () => {
  assert.equal(outcome(600, 603, 603), 'kept');
  assert.equal(outcome(600, 603, 608), 'kept');
  assert.equal(outcome(603, 603, 606), 'saved');
  assert.equal(outcome(603, 603, 603.5), 'missed'); // moins d'une minute pour changer
  assert.equal(outcome(600, 603, 600), 'missed'); // le second est parti en avance
});

test('départs proposés : les trois suivants, dans le quart d’heure', () => {
  const second = [599, 601, 602, 606, 610, 614].map((m) => departure(m, [0, 0, 0]));
  assert.deepEqual(nextChoices(second, 600).map((c) => c.margin), [2, 6, 10]);
  assert.deepEqual(nextChoices(second, 620), []);
});

test('croise seulement les passages du même jour', () => {
  const first = [departure(600, [0, 4, 4])];
  const second = [departure(603, [0, 3, 0]), departure(606, [0], [DAYS[1]])];
  const counts = countByMargin(first, second);
  assert.deepEqual(counts.get(3), { kept: 1, saved: 1, missed: 1 });
  assert.deepEqual(counts.get(6), { kept: 1, saved: 0, missed: 0 });
  assert.deepEqual(dayByDay(first[0], second[0]).map((d) => [d.iso, d.result]),
    [[DAYS[2], 'missed'], [DAYS[1], 'saved'], [DAYS[0], 'kept']]);
});

test('les parts font toujours 100', () => {
  assert.deepEqual(shares({ kept: 1, saved: 1, missed: 1 }), { kept: 33, saved: 33, missed: 34 });
  const { kept, saved, missed } = shares({ kept: 197, saved: 1, missed: 2 });
  assert.equal(kept + saved + missed, 100);
  assert.ok(missed >= 0);
});

test('une part se dit à la dizaine', () => {
  assert.equal(chance(54), 'Ça marche environ 5 fois sur 10.');
  assert.equal(chance(97), 'Ça marche presque toujours.');
  assert.equal(chance(3), 'Ça ne marche presque jamais.');
});

test('un départ sans relevé ne donne aucun jour', () => {
  assert.deepEqual(dayByDay({ minute: 600, days: 0, hasStats: false }, departure(603, [0, 0, 0])), []);
});
