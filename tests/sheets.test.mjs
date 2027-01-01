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
const { directions, following, today, whyBlock } = await import('../web/sheets.js');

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

test('les départs sont regroupés par destination, avec leur quai, du plus proche au plus lointain', () => {
  const at = (line, headsign, time) => ({ line, headsign, time });
  const quay = { line: '3', stop: 'a', headsign: 'Juvignac / Mosson' };
  const silent = { line: '1', stop: 'b', headsign: 'Odysseum' };
  const { rows, others } = directions({
    departures: [at('3', 'Mosson', 10), at('1', 'Mosson', 20), at('3', 'Juvignac', 30), at('3', 'Mosson', 40)],
    platforms: [quay, silent],
  });
  assert.deepEqual(rows.map((r) => [r.line, r.headsign, r.departures.length]),
    [['3', 'Mosson', 2], ['1', 'Mosson', 1], ['3', 'Juvignac', 1]]);
  // Un quai partagé par deux destinations est cité sous chacune ; la ligne 1 n'y prend rien.
  assert.deepEqual(rows.map((r) => r.platforms), [[quay], [], [quay]]);
  // Un quai sans départ annoncé garde son affluence, à part.
  assert.deepEqual(others, [silent]);
});

test('les départs suivants tiennent en une ligne', () => {
  const now = today.now;
  today.now = () => 1_800_000_000;
  const inMinutes = (...list) => list.map((m) => ({ time: 1_800_000_000 + m * 60 }));
  assert.equal(following(inMinutes(3)), null);
  assert.equal(following(inMinutes(3, 11, 20, 31)), 'puis 11, 20 min');
  assert.equal(following(inMinutes(0, 0, 9)), 'puis < 1, 9 min');
  assert.equal(following(inMinutes(3, 11, 75)), 'puis 11 min');
  assert.match(following(inMinutes(3, 75, 90)), /^puis \d\d:\d\d$/);
  today.now = now;
});
