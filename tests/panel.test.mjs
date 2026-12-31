import assert from 'node:assert/strict';
import test from 'node:test';
import { originOf } from '../web/panel.js';

test('la fiche distingue position apprise, estimée et relevé brut', () => {
  const follower = {};
  assert.equal(originOf({ follower, motion: { learned: true } }), 'learned');
  assert.equal(originOf({ follower, motion: { learned: false } }), 'forecast');
  assert.equal(originOf({ follower, motion: {} }), 'forecast'); // collecteur pas encore à jour
  assert.equal(originOf({ follower, motion: { learned: false, held: true } }), 'reported'); // retenu à quai
  assert.equal(originOf({ follower: null, motion: null }), 'reported'); // bus, ou tram hors de sa voie
});
