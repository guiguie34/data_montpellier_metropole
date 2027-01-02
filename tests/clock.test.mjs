import assert from 'node:assert/strict';
import test from 'node:test';

import { DAY_END, serviceHour, serviceMinute } from '../web/clock.js';

test('la nuit, un tram de 1 h 50 appartient encore à la veille', () => {
  const at = (iso) => Date.parse(iso);
  assert.equal(serviceMinute(at('2027-01-09T01:50:00+01:00')), 1550);
  assert.equal(serviceMinute(at('2027-01-09T04:59:00+01:00')), 1739);
  assert.equal(serviceMinute(at('2027-01-09T05:00:00+01:00')), 300);
  // Les vues d'affluence s'arrêtent à la fin de l'enquête.
  assert.equal(serviceHour(at('2027-01-09T01:50:00+01:00')), DAY_END);
  assert.equal(serviceHour(at('2027-01-09T08:30:00+01:00')), 8.5);
});
