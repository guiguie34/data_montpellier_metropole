import assert from 'node:assert/strict';
import test from 'node:test';

/** Juste assez de DOM pour lire le texte d'une fiche. */
globalThis.document = {
  createElement: (tag) => ({
    tag,
    children: [],
    append(...nodes) { this.children.push(...nodes); },
    get text() { return this.children.map((c) => c.text ?? String(c)).join(' '); },
  }),
};
const { today, whyBlock } = await import('../web/sheets.js');

const MARKET = { title: 'Marché de Noël', lines: ['4', '5'], active: true };
const MATCH = { title: 'Rugby', lines: ['5'], active: false };
const explain = (events, line = '5') => {
  today.events = events;
  return whyBlock({ index: 50, causes: { events: 50 }, length: 43.7, stops: [] }, line, false).text;
};

test('un match en cours n’est pas cité à côté du marché qui remplit la rame', () => {
  const text = explain([MARKET, MATCH]);
  assert.match(text, /Marché de Noël/);
  assert.doesNotMatch(text, /Rugby/);
});

test('le match est cité quand son public se déplace', () => {
  assert.match(explain([MARKET, { ...MATCH, active: true }]), /Marché de Noël, Rugby/);
});

test('des voyageurs encore en route gardent le nom de leur événement', () => {
  assert.match(explain([MATCH]), /Rugby/);
});

test('un événement d’une autre ligne n’est jamais cité', () => {
  const text = explain([MATCH, { ...MARKET, lines: ['4'] }], '4');
  assert.doesNotMatch(text, /Rugby/);
  assert.match(explain([{ ...MARKET, lines: ['4'] }]), /Événement/);
});
