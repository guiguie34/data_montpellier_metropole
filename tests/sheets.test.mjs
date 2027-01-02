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
const { atPlace, directions, following, punctuality, today, untrackedText, whyBlock } = await import('../web/sheets.js');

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
  const at = (line, terminus, time, stop = 'a') => ({ line, terminus, time, stop });
  const quay = { line: '3', stop: 'a', headsign: 'Juvignac / Mosson' };
  const silent = { line: '1', stop: 'b', headsign: 'Odysseum' };
  const { rows, others } = directions({
    departures: [at('3', 'Mosson', 10), at('1', 'Mosson', 20, 'c'), at('3', 'Juvignac', 30), at('3', 'Mosson', 40)],
    platforms: [quay, silent],
  });
  assert.deepEqual(rows.map((r) => [r.line, r.name, r.departures.length]),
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
  assert.match(following(inMinutes(3, 75, 90)), /^puis à \d\d:\d\d$/);
  today.now = now;
});

test('un terminus écrit de deux façons ne fait qu’une ligne, mais deux sens en font deux', () => {
  const go = (line, headsign, terminus, way, time) => ({ line, headsign, terminus, way, time, stop: 'x' });
  const names = (...departures) => directions({ departures, platforms: [] }).rows.map((r) => [r.name, r.departures.map((d) => d.time)]);
  assert.deepEqual(
    names(go('13', 'Ch Gaulle Via Aig', 'Charles de Gaulle', null, 1), go('13', 'Charles de Gaulle', 'Charles de Gaulle', null, 37),
      go('13', 'Ch Gaulle Via Aig', 'Charles de Gaulle', null, 94)),
    [['Charles de Gaulle', [1, 37, 94]]],
  );
  assert.deepEqual(
    names(go('4', 'Garcia Lorca A', 'Garcia Lorca', 'A', 5), go('4', 'Garcia Lorca B', 'Garcia Lorca', 'B', 6)),
    [['Garcia Lorca sens\u00a0A', [5]], ['Garcia Lorca sens\u00a0B', [6]]],
  );
  // Course absente des horaires : seul le nom du flux reste.
  assert.deepEqual(names(go('6', 'Euromédecine', null, null, 3)), [['Euromédecine', [3]]]);
});

test('un passage calculé n’est jamais annoncé « à l’heure », mais son retard connu reste affiché', () => {
  assert.equal(punctuality({ delay: 0, planned: true }).text, 'horaire prévu');
  assert.equal(punctuality({ delay: null, planned: true }).text, 'horaire prévu');
  assert.equal(punctuality({ delay: 240, planned: true }).text, '4 min de retard');
  assert.equal(punctuality({ delay: 0, planned: false }).text, 'à l’heure');
  assert.equal(punctuality({ delay: null }), null);
});

test('les lignes sans direct sont nommées une fois chacune', () => {
  const lines = new Map([['21', { name: '21' }], ['27', { name: '27' }], ['31', { name: '31' }]]);
  const go = (line, untracked) => ({ line, untracked });
  assert.equal(untrackedText([go('21')], lines), null);
  assert.match(untrackedText([go('21', true), go('21', true), go('27')], lines), /pour la ligne 21 :/);
  assert.match(untrackedText([go('21', true), go('27', true), go('31', true)], lines), /pour les lignes 21, 27 et 31 :/);
});

test('un bus qui s’arrête à deux endroits est annoncé à chacun, à son heure', () => {
  const now = today.now;
  today.now = () => 100;
  const data = {
    departures: [
      { line: '15', trip: 'T', stop: 'nord', time: 150, also: [{ stop: 'sud', time: 210, delay: 0 }] },
      { line: '2', trip: 'U', stop: 'quai', time: 120 },
    ],
    platforms: [{ line: '2', stop: 'quai' }],
  };
  assert.deepEqual(atPlace(data, { quays: ['sud'] }).departures.map((d) => [d.line, d.time]), [['15', 210]]);
  const tram = atPlace(data, { quays: ['quai'] });
  assert.deepEqual([tram.departures.length, tram.platforms.length], [1, 1]);
  today.now = now;
});
