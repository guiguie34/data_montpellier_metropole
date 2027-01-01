import assert from 'node:assert/strict';
import test from 'node:test';
import { isTraced } from '../web/layers.js';
import { find, split } from '../web/search.js';

const line = (id, longName, mode = 'tram', vehicle = mode) => [id, { id, name: id, longName, mode, vehicle }];
const LINES = new Map([
  line('1', 'Mosson - Gare Sud de France'), line('2', 'Védas - Jacou'), line('A', 'Sablassou - Europe', 'tram', 'bustram'),
  line('13', 'Occitanie - Charles de Gaulle', 'bus'), line('21', 'Gare de Baillargues - Carnon', 'bus'),
]);
const stop = (name, ...lines) => [name, { id: name, name, lines }];
const STOPS = new Map([
  stop('Ancienne Gare', '21'), stop('Gare de Baillargues', '21'), stop('Gare Saint-Roch', '1', '2'),
  stop('La Gaillarde', '13'), stop('Lagarde', '13'), stop('Hôtel de Ville', '1'),
]);
const names = (text) => find(text, LINES, STOPS).stops.map((s) => s.name);

test('les arrêts de tram passent devant, puis ceux dont un mot commence ainsi', () => {
  assert.deepEqual(names('gare'), ['Gare Saint-Roch', 'Gare de Baillargues', 'Ancienne Gare']);
  assert.deepEqual(names('ga'), ['Gare Saint-Roch', 'Gare de Baillargues', 'Ancienne Gare', 'La Gaillarde', 'Lagarde']);
  assert.deepEqual(names('HOTEL-de'), ['Hôtel de Ville']);
});

test('les lignes ne passent devant que si l’on en demande une', () => {
  const ids = (text) => find(text, LINES, STOPS).lines.map((l) => l.id);
  assert.equal(find('gare', LINES, STOPS).linesFirst, false);
  assert.deepEqual(ids('gare'), ['1', '21']);
  for (const text of ['13', 'ligne 13', 'bus 13']) {
    assert.equal(find(text, LINES, STOPS).linesFirst, true);
    assert.equal(ids(text)[0], '13');
  }
  assert.deepEqual(ids('tram 13'), []);
  assert.equal(ids('bustram')[0], 'A');
  assert.equal(find('  ', LINES, STOPS), null);
});

test('le texte tapé est repéré dans le nom malgré accents et tirets', () => {
  assert.deepEqual(split('Hôtel de Ville', 'hotel'), ['', 'Hôtel', ' de Ville']);
  assert.deepEqual(split('Gare Saint-Roch', 'saint r'), ['Gare ', 'Saint-R', 'och']);
  assert.deepEqual(split('Mosson', 'gare'), ['Mosson', '', '']);
});

test('une ligne connue seulement d’arrêt en arrêt n’a pas de vrai tracé', () => {
  const path = (step) => Array.from({ length: 10 }, (_, i) => [3.87, 43.6 + i * step]);
  assert.equal(isTraced([path(0.0003)]), true); // un point tous les 33 m
  assert.equal(isTraced([path(0.006)]), false); // un point tous les 670 m
  assert.equal(isTraced([]), false);
});
