import assert from 'node:assert/strict';
import test from 'node:test';

import {
  chance, changeMinutes, countByMargin, dayByDay, estimate, isMeasured, measuredDayType, nearbyStops, nextChoices, opposite, outcome, readChoices, shares,
  similarCases,  walkMinutes, writeChoices,
} from '../web/correspondance/calcul.js';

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

test('changer d’arrêt demande le temps de marcher', () => {
  assert.equal(outcome(600, 602, 602, 3), 'missed');
  assert.equal(outcome(600, 602, 603, 3), 'saved');
  assert.deepEqual(nextChoices([602, 603, 609].map((m) => departure(m, [0])), 600, 3).map((c) => c.margin), [3, 9]);
  assert.equal(walkMinutes(10), 1);
  assert.equal(walkMinutes(72), 2);
  assert.equal(walkMinutes(200), 4);
});

test('arrêts voisins : les plus proches, et seulement s’ils apportent une ligne', () => {
  const at = (id, metresNorth, lines) => ({ id, lat: 43.6 + metresNorth / 111_200, lon: 3.88, lines });
  const gare = at('gare', 0, ['1', '2']);
  const near = nearbyStops(gare, [gare, at('pont', 240, ['8']), at('republique', 70, ['3', '4']), at('meme', 50, ['1']),
    at('doublon', 100, ['4']), at('loin', 260, ['9'])]);
  assert.deepEqual(near.map((s) => s.id), ['republique', 'pont']);
  // Un arrêt déjà choisi reste, même sans ligne nouvelle, mais jamais s'il est trop loin.
  const stops = [gare, at('meme', 50, ['1']), at('loin', 260, ['9'])];
  assert.deepEqual(nearbyStops(gare, stops, 'meme').map((s) => s.id), ['meme']);
  assert.deepEqual(nearbyStops(gare, stops, 'loin'), []);
});

test('le temps de changement dépend de l’endroit où s’arrête chaque ligne', () => {
  const at = (metresNorth, lines) => ({ lat: 43.6 + metresNorth / 111_200, lon: 3.88, lines });
  const europe = { ...at(0, ['1', '4', 'A', '15']), places: [at(0, ['1', '4', '15']), at(86, ['A']), at(160, ['16', '15'])] };
  assert.equal(changeMinutes(europe, '1', europe, '4'), 1); // même endroit
  assert.equal(changeMinutes(europe, '1', europe, 'A'), 2);
  assert.equal(changeMinutes(europe, 'A', europe, '1'), 2);
  assert.equal(changeMinutes(europe, '1', europe, '16'), 3);
  assert.equal(changeMinutes(europe, '16', europe, '15'), 1); // la 15 passe aux deux endroits
  const voisin = at(240, ['8']);
  assert.equal(changeMinutes(europe, '1', voisin, '8'), 5); // arrêt voisin, sans endroits séparés
  assert.equal(changeMinutes(europe, '16', voisin, '8'), 2);
});

test('les choix survivent à l’adresse de la page', () => {
  const choices = {
    stop: 'Place de l’Europe', from: { line: '4', next: '41129' }, to: { stop: '43127', line: '1', next: 'U_24' }, minute: 1445, dayType: 'week',
  };
  assert.deepEqual(readChoices(`?${writeChoices(choices)}`), choices);
  assert.deepEqual(readChoices('?arret=Corum&de=4&vers=a.b&h=midi'), { stop: 'Corum', from: null, to: null, minute: null, dayType: null });
  assert.equal(writeChoices({ stop: 'Corum' }), 'arret=Corum');
});

test('trajet retour et type de jour d’ouverture', () => {
  const series = [{ line: '1', next: 'a' }, { line: '1', next: 'b' }, { line: '2', next: 'c' }];
  assert.equal(opposite(series, series[0]), series[1]);
  assert.equal(opposite(series, series[2]), null);
  const measured = [{ departures: [[480, 3, 0, 0, 0, 0, [], []]] }];
  const payload = { today: 'holiday', types: { holiday: [{ departures: [[480, 1, 0]] }], week: measured } };
  assert.equal(isMeasured(payload, 'holiday'), false);
  assert.equal(isMeasured(payload, null), false);
  assert.equal(measuredDayType(payload, ['saturday', 'week']), 'week');
  assert.equal(measuredDayType({ ...payload, today: 'week' }, []), 'week');
  assert.equal(measuredDayType({ today: 'week', types: {} }, ['week']), null);
});

test('l’estimation part des changements semblables, puis suit le changement précis', () => {
  const similar = { kept: 70, saved: 10, missed: 20 };
  const days = (held, missed) => [...Array(held).fill({ result: 'kept' }), ...Array(missed).fill({ result: 'missed' })];
  assert.equal(estimate(similar, []), 80);
  assert.equal(Math.round(estimate(similar, days(2, 2))), 74); // quatre jours pèsent peu
  assert.equal(Math.round(estimate(similar, days(15, 15))), 60); // trente jours l'emportent
  const counts = new Map([[3, { kept: 1, saved: 0, missed: 0 }], [4, { kept: 2, saved: 1, missed: 1 }], [6, { kept: 9, saved: 9, missed: 9 }]]);
  assert.deepEqual(similarCases(counts, 4), { kept: 3, saved: 1, missed: 1 });
});
