import assert from 'node:assert/strict';
import test from 'node:test';
import {
  accuracyErrorText, accuracyPath, accuracyStats, originOf, renderVehicleSheet, splitPlaces,
} from '../web/panel.js';

function fakeNode(tag) {
  const classes = new Set();
  const attrs = new Map();
  const node = {
    tag,
    children: [],
    dataset: {},
    style: { setProperty(k, v) { this[k] = v; } },
    classList: {
      add(...names) { names.forEach((n) => classes.add(n)); },
      contains(name) { return classes.has(name) || (node.className ?? '').split(/\s+/).includes(name); },
    },
    setAttribute(name, value) { attrs.set(name, String(value)); },
    getAttribute(name) { return attrs.get(name); },
    append(...items) { this.children.push(...items); },
    prepend(...items) { this.children.unshift(...items); },
    querySelector(selector) {
      for (const child of this.children) {
        if (!child || typeof child !== 'object') continue;
        if (selector.startsWith('.') ? child.classList.contains(selector.slice(1)) : child.tag === selector) {
          return child;
        }
        const nested = child.querySelector(selector);
        if (nested) return nested;
      }
      return null;
    },
    get text() { return this.children.map((c) => (c && typeof c === 'object' ? c.text : String(c))).join(' '); },
    get textContent() { return this.text; },
    set textContent(value) { this.children = [String(value)]; },
  };
  return node;
}

function withFakeDom(fn) {
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', {
    value: {
      createElement: (tag) => fakeNode(tag),
      createElementNS: (_ns, tag) => fakeNode(tag),
    },
    configurable: true,
    writable: true,
  });
  try {
    return fn();
  } finally {
    if (saved) Object.defineProperty(globalThis, 'document', saved);
    else delete globalThis.document;
  }
}

test('la fiche distingue position apprise, estimée et relevé brut', () => {
  const follower = {};
  assert.equal(originOf({ follower, motion: { learned: true } }), 'learned');
  assert.equal(originOf({ follower, motion: { learned: false } }), 'forecast');
  assert.equal(originOf({ follower, motion: {} }), 'forecast'); // collecteur pas encore à jour
  assert.equal(originOf({ follower, motion: { learned: false, held: true } }), 'reported'); // retenu à quai
  assert.equal(originOf({ follower: null, motion: null }), 'reported'); // bus, ou tram hors de sa voie
});

test('texte d’un écart en mètres', () => {
  assert.equal(accuracyErrorText(0), 'au bon endroit');
  assert.equal(accuracyErrorText(-0.4), 'au bon endroit');
  assert.equal(accuracyErrorText(37), '37 m trop en avant');
  assert.equal(accuracyErrorText(-120), '120 m trop en arrière');
});

test('moyenne réelle, seuil de 5 points, dépassement ±300 et coupure de la courbe', () => {
  const t0 = 1_800_000_000;
  // Moins de 5 points : pas de courbe ni de moyenne.
  assert.equal(accuracyStats([]), null);
  assert.equal(accuracyStats([[t0, 10], [t0 + 30, -20], [t0 + 60, 5], [t0 + 90, 0]]), null);

  // 6 points avec dépassements (+450 et -510) et un trou de 130 s (> 100 s) + un écart exact de 100 s.
  const raw = [
    [t0, 450],
    [t0 + 30, 0],
    [t0 + 130, -510], // +100 s : encore relié
    [t0 + 260, 60], // +130 s : courbe coupée
    [t0 + 290, -30],
    [t0 + 420, 30], // +130 s : point isolé
  ];
  const stats = accuracyStats(raw);
  assert.ok(stats);
  // Moyenne sur les vraies valeurs : (450 + 0 + 510 + 60 + 30 + 30) / 6 = 180 m.
  assert.equal(stats.average, 180);
  assert.equal(stats.minutes, 7);

  // Échelle fixe ±300 m : les dépassements sont collés au bord et repérés, sans perdre leur vraie valeur.
  assert.equal(stats.points[0].error, 450);
  assert.equal(stats.points[0].clamped, 300);
  assert.equal(stats.points[0].y, 0);
  assert.equal(stats.points[0].overflow, 'high');

  assert.equal(stats.points[2].error, -510);
  assert.equal(stats.points[2].clamped, -300);
  assert.equal(stats.points[2].y, 100);
  assert.equal(stats.points[2].overflow, 'low');

  assert.equal(stats.points[1].y, 50);
  assert.equal(stats.points[1].overflow, null);

  // Trois segments : [0, 1, 2], [3, 4], [5] ; le tracé SVG contient 2 sous-chemins M...L.
  assert.deepEqual(stats.segments.map((s) => s.length), [3, 2, 1]);
  const d = accuracyPath(stats.segments);
  assert.equal(d.match(/M/g)?.length, 2);
});

test('un seul bloc réunit l’origine de la position et sa précision', () => {
  const line = { id: '1', name: '1', longName: 'Mosson - Odysseum', color: '#005ca9', textColor: '#fff', mode: 'tram' };
  const vehicle = { id: '2001', headsign: 'Odysseum', time: 1_800_000_120, delay: 0, follower: {}, motion: { learned: true } };
  const t0 = 1_800_000_000;
  const position = (blocks) => {
    const found = blocks.filter((b) => /^vehicle-(position|origin|accuracy)$/.test(b.dataset?.key));
    assert.equal(found.length, 1);
    return found[0];
  };

  withFakeDom(() => {
    // Requête en erreur : l'origine seule, sans promettre de courbe.
    const onError = renderVehicleSheet({
      vehicle, line, officialLine: line, stops: null, accuracy: null, stopsError: { status: 500 }, onClose: () => {},
    });
    const bare = position(onError);
    assert.match(bare.text, /Position apprise/);
    assert.doesNotMatch(bare.text, /précision|Écart/);

    // Moins de 5 points : l'origine, sans moyenne, avec le texte d'attente.
    const few = renderVehicleSheet({
      vehicle, line, officialLine: line, stops: [], accuracy: [[t0, 10], [t0 + 30, -5]], stopsError: null, onClose: () => {},
    });
    const accBlock = position(few);
    assert.match(accBlock.text, /Relevé TaM de/);
    assert.equal(accBlock.open, false);
    assert.equal(accBlock.querySelector('.accuracy-avg'), null);
    assert.match(accBlock.text, /Courbe de précision dans quelques minutes/);

    // Véhicule sans trajectoire prévue : aucune courbe à promettre.
    const untracked = renderVehicleSheet({
      vehicle: { ...vehicle, follower: null, motion: null }, line, officialLine: line, stops: [], accuracy: [], stopsError: null, onClose: () => {},
    });
    assert.match(position(untracked).text, /Position de la TaM/);
    assert.doesNotMatch(position(untracked).text, /précision|Écart/);

    // 5 points sur 1 minute avec dépassement > 300 m : moyenne, durée, triangle et vraie valeur dans le tableau.
    const pts = [[t0, 420], [t0 + 15, 0], [t0 + 30, -20], [t0 + 45, 10], [t0 + 60, -10]];
    const full = renderVehicleSheet({
      vehicle, line, officialLine: line, stops: [], accuracy: pts, stopsError: null, onClose: () => {},
    });
    const block = position(full);
    assert.match(block.text, /Position apprise/);
    assert.equal(block.querySelector('.accuracy-avg').text, '92 m d’écart');
    assert.match(block.text, /sur 1 min\./);
    assert.ok(block.querySelector('.accuracy-out'));
    assert.ok(block.querySelector('.accuracy-plot').getAttribute('aria-label'));
    assert.match(block.querySelector('.accuracy-table').text, /420 m trop en avant/);
  });
});

test('le parcours replie les arrêts lointains mais garde le terminus', () => {
  const line = { id: '1', name: '1', longName: 'Mosson - Odysseum', color: '#005ca9', textColor: '#fff', mode: 'tram' };
  const t0 = Math.round(Date.now() / 1000);
  const vehicle = { id: '2001', headsign: 'Odysseum', time: t0, delay: 180, follower: {}, motion: { learned: true }, crowding: 'low', why: { index: 28, causes: {}, stops: [] } };
  const sheet = (count) => renderVehicleSheet({
    vehicle, line, officialLine: line, stops: Array.from({ length: count }, (_, i) => ({ name: `Arrêt${i + 1}`, time: t0 + 90 + i * 60 })),
    accuracy: [], stopsError: null, onClose: () => {},
  });
  withFakeDom(() => {
    const long = sheet(14);
    const route = long.find((b) => b.className === 'route');
    assert.equal(route.children.length, 7); // cinq arrêts, le repli, le terminus
    assert.match(route.querySelector('details').text, /^8 autres arrêts/);
    assert.match(route.children.at(-1).text, /^Arrêt14/);
    assert.match(long[1].text, /Prochain arrêt Arrêt1 .*Faible .*28 sur 100/);
    assert.match(long[0].text, /3 min de retard +· relevé de/);

    // Jamais de repli pour un seul arrêt.
    assert.equal(sheet(7).find((b) => b.className === 'route').children.length, 7);
    assert.equal(sheet(7).find((b) => b.className === 'route').querySelector('details'), null);
    assert.equal(sheet(1).find((b) => b.className === 'route').children.length, 1);
    assert.match(sheet(0).find((b) => b.className === 'sub').text, /Fin de parcours/);
  });
});

test('l’endroit touché vient en premier, les autres du plus proche au plus loin', () => {
  const places = [{ lat: 43.6, lon: 3.88, lines: ['2'] }, { lat: 43.602, lon: 3.88, lines: ['13'] }, { lat: 43.601, lon: 3.88, lines: ['15'] }];
  assert.deepEqual(splitPlaces(places, places[1]).map((p) => [p.lines[0], Math.round(p.away / 10) * 10]), [['13', 0], ['15', 110], ['2', 220]]);
  assert.deepEqual(splitPlaces(places, undefined), places);
  assert.deepEqual(splitPlaces(undefined, undefined), []);
});
